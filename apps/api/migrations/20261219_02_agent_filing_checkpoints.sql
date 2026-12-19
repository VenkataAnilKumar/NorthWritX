-- Migration date: 2026-12-19
-- One logical file operation (ordinal 1) per completed synthetic research run.
-- The disposable destination and its ledger are deliberately absent from this migration.
create table if not exists public.agent_filings (
  run_id uuid primary key references public.agent_runs(id) on delete cascade,
  call_key text not null unique,
  payload text not null,
  digest text not null,
  checkpoint text not null,
  expires_at timestamptz not null,
  approved_by uuid,
  state text not null check (state in ('review','queued','dispatching','partial','recorded','completed','cancelled','expired','blocked')),
  stop_requested boolean not null default false,
  lookup_only boolean not null default false,
  job_id uuid unique,
  receipt uuid unique,
  events jsonb not null default '[]'
);
alter table public.agent_filings enable row level security;
revoke all on public.agent_filings from public, anon, authenticated, service_role;

-- Resolve the exact approved revision again, including its pinned evidence and attribution.
create or replace function public.research_filing_payload(r public.agent_runs, catalog jsonb)
returns text language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'operation','File memo','destination','Isolated test archive','recipient','Synthetic review team',
    'revision',r.revision,'content',jsonb_build_object('question',m.question,'finding',m.finding,
      'as_of',m.as_of,'evidence',r.input->'evidence')
  )::text
  from public.research_memos m
  where m.id=r.memo_id and m.project_id=r.project_id and m.created_by=r.actor_id
    and r.status='completed' and m.question=r.input->>'question' and m.finding=r.input->>'finding'
    and m.as_of=(r.input->>'as_of')::date and m.passage->>'source_type'='synthetic_statute'
    and jsonb_build_array(m.passage)=public.research_run_sources(r.input,catalog)
    and public.research_checkpoint(r,jsonb_build_array(m.passage))=r.checkpoint;
$$;
revoke all on function public.research_filing_payload(public.agent_runs,jsonb) from public,anon,authenticated;

create or replace function public.filing_checkpoint(r public.agent_runs, f public.agent_filings)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_array('approve-filing@1',r.id,r.actor_id,r.project_id,r.org_id,
    r.memo_id,r.checkpoint,f.call_key,f.digest,extract(epoch from f.expires_at))::text,'UTF8')),'hex');
$$;
revoke all on function public.filing_checkpoint(public.agent_runs,public.agent_filings) from public,anon,authenticated;

create or replace function public.research_filing(
  p_project uuid, p_actor uuid, p_run uuid, p_catalog jsonb, p_action text, p_checkpoint text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.agent_runs%rowtype;
  f public.agent_filings%rowtype;
  current_payload text;
  event_name text;
begin
  -- Reuse the actor, workspace, policy and editor checks and keep the run locked.
  perform public.research_run(p_project,p_actor,'read',p_run,'{}',p_catalog);
  select * into strict r from public.agent_runs where id=p_run and status='completed';
  select * into f from public.agent_filings where run_id=p_run for update;
  current_payload := public.research_filing_payload(r,p_catalog);
  if f.run_id is null and p_action='read' then
    return jsonb_build_object('state',case when current_payload is null then 'unavailable' else 'available' end);
  end if;
  if p_action='prepare' then
    if current_payload is null then raise exception 'invalid_memo'; end if;
    if f.run_id is null then
      f.run_id := r.id;
      f.call_key := r.id::text || ':file:1';
      f.payload := current_payload;
      f.digest := encode(sha256(convert_to(f.payload,'UTF8')),'hex');
      f.events := '[]';
    elsif f.payload is distinct from current_payload or f.stop_requested or f.receipt is not null
      or f.state not in ('review','expired') then raise exception 'invalid_filing'; end if;
    if f.state is distinct from 'review' or f.expires_at <= clock_timestamp() then
      f.expires_at := clock_timestamp()+interval '15 minutes';
      f.checkpoint := public.filing_checkpoint(r,f);
      f.state := 'review';
      f.approved_by := null;
      f.job_id := null;
      event_name := 'prepared';
    end if;
  elsif f.run_id is null then raise no_data_found;
  elsif p_action='read' then null;
  elsif p_checkpoint is distinct from f.checkpoint then raise exception 'stale_filing';
  elsif p_action='approve' then
    if f.state='review' then
      if f.expires_at <= clock_timestamp() or f.payload is distinct from current_payload
        or f.checkpoint is distinct from public.filing_checkpoint(r,f) then raise exception 'stale_filing'; end if;
      f.approved_by := p_actor;
      f.lookup_only := false;
      f.state := 'queued';
      event_name := 'approved';
    elsif f.state not in ('queued','dispatching','recorded','completed') or f.stop_requested then
      raise exception 'invalid_decision';
    end if;
  elsif p_action='reconcile' and f.state='partial' then
    f.lookup_only := true;
    f.state := 'queued';
    event_name := 'lookup_requested';
  elsif p_action='cancel' and f.state in ('review','queued','dispatching','partial','cancelled') then
    if not f.stop_requested then
      f.stop_requested := true;
      if f.state='review' or (f.state='queued' and not f.lookup_only) then f.state := 'cancelled'; end if;
      event_name := 'stop_requested';
    end if;
  else raise exception 'invalid_decision';
  end if;
  if event_name is not null then
    if event_name in ('approved','lookup_requested') then
      f.job_id := gen_random_uuid();
      insert into public.db_jobs(id,kind,payload,max_attempts)
        values(f.job_id,'research.file',jsonb_build_object('projectId',p_project),3);
    end if;
    f.events := f.events || jsonb_build_array(jsonb_build_object('event',event_name,'at',clock_timestamp(),
      'actor',p_actor,'checkpoint',f.checkpoint,'expires_at',f.expires_at));
    insert into public.agent_filings(run_id,call_key,payload,digest,checkpoint,expires_at,approved_by,state,
        stop_requested,lookup_only,job_id,events)
      values(f.run_id,f.call_key,f.payload,f.digest,f.checkpoint,f.expires_at,f.approved_by,f.state,
        coalesce(f.stop_requested,false),coalesce(f.lookup_only,false),f.job_id,f.events)
      on conflict(run_id) do update set checkpoint=excluded.checkpoint,expires_at=excluded.expires_at,
        approved_by=excluded.approved_by,state=excluded.state,stop_requested=excluded.stop_requested,
        lookup_only=excluded.lookup_only,job_id=excluded.job_id,events=excluded.events;
  end if;
  return jsonb_build_object('state',case when f.state='review' and f.expires_at<=clock_timestamp() then 'expired' else f.state end,
    'checkpoint',f.checkpoint,'expires_at',f.expires_at,'receipt',f.receipt,'stop_requested',coalesce(f.stop_requested,false),
    'payload',case when f.payload=current_payload then f.payload::jsonb end,'digest',f.digest,'events',f.events);
end;
$$;
revoke all on function public.research_filing(uuid,uuid,uuid,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.research_filing(uuid,uuid,uuid,jsonb,text,text) to service_role;

-- Each RPC owns one transaction. Reconciliation uses only the key and digest,
-- even after revocation. Only a current, authorized dispatch can release bytes.
create or replace function public.research_filing_step(
  p_job uuid, p_attempt integer, p_claimed_at timestamptz, p_project uuid, p_catalog jsonb,
  p_phase text, p_receipt uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.db_jobs%rowtype;
  r public.agent_runs%rowtype;
  f public.agent_filings%rowtype;
  project public.projects%rowtype;
  event_name text;
  result jsonb;
begin
  select * into j from public.db_jobs where id=p_job and kind='research.file' and status='running'
    and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return null; end if;
  select a.* into r from public.agent_runs a join public.agent_filings b on a.id=b.run_id
    where b.job_id=j.id for update of a;
  if not found or r.project_id is distinct from p_project then return null; end if;
  select * into f from public.agent_filings where run_id=r.id and job_id=j.id for update;
  if not found or f.state not in ('queued','dispatching','recorded') then return null; end if;
  select * into project from public.projects where id=r.project_id for share;
  if j.claimed_at <= clock_timestamp()-interval '600 seconds' then raise exception 'expired_claim'; end if;
  result := jsonb_build_object('key',f.call_key,'digest',f.digest,'receipt',f.receipt);
  if p_phase='inspect' then return result;
  elsif p_phase='complete' and f.receipt is not null then
    f.state := 'completed';
    event_name := 'completed';
  elsif f.receipt is not null then return null;
  elsif p_phase='record' and p_receipt is not null then
    f.receipt := p_receipt;
    f.state := 'recorded';
    event_name := 'receipt';
  elsif p_phase='pause' then
    f.state := 'partial';
    event_name := 'unknown_outcome';
  elsif p_phase in ('intent','dispatch') then
    if p_phase='dispatch' and f.state<>'dispatching' then return null; end if;
    if f.stop_requested then f.state := 'cancelled';
    elsif f.lookup_only or f.expires_at<=clock_timestamp() then f.state := 'expired';
    elsif f.approved_by is distinct from r.actor_id or project.org_id is distinct from r.org_id
      or coalesce(public.project_access_role(project.id,project.user_id,project.org_id,r.actor_id::text,
        (select email from auth.users where id=r.actor_id)),'') not in ('owner','editor')
      or f.payload is distinct from public.research_filing_payload(r,p_catalog)
      or f.digest is distinct from encode(sha256(convert_to(f.payload,'UTF8')),'hex')
      or f.checkpoint is distinct from public.filing_checkpoint(r,f) then
      f.state := 'blocked';
    elsif p_phase='dispatch' then return result || jsonb_build_object('payload',f.payload);
    else
      f.state := 'dispatching';
      result := result || jsonb_build_object('payload',f.payload);
    end if;
    event_name := f.state;
  else raise exception 'invalid_filing_step';
  end if;
  update public.agent_filings set state=f.state,receipt=f.receipt,
    events=events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event',event_name,'attempt',p_attempt))
    where run_id=r.id;
  return case when f.state='dispatching' then result else null end;
end;
$$;
revoke all on function public.research_filing_step(uuid,integer,timestamptz,uuid,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.research_filing_step(uuid,integer,timestamptz,uuid,jsonb,text,uuid) to service_role;

create or replace function public.failed_filing_job() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_filings set state='partial',
    events=events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event','worker_failed'))
    where job_id=new.id and state in ('queued','dispatching','recorded');
  return new;
end;
$$;
revoke all on function public.failed_filing_job() from public,anon,authenticated;
drop trigger if exists failed_filing_job on public.db_jobs;
create trigger failed_filing_job after update of status on public.db_jobs
  for each row when (new.kind='research.file' and new.status='failed')
  execute function public.failed_filing_job();
