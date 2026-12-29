-- Migration date: 2026-12-29
-- One approved report revision can be filed once to Google Drive, by the reviewer who approved it.
-- An app is off until a firm administrator, or the owner of a personal workspace, turns it on.
-- Rows are never updated or deleted, so the table is also the history.
create table if not exists public.app_policies (
  id bigint generated always as identity primary key,
  org_id uuid references public.organizations(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete cascade,
  app text not null check (app='google-drive-filing@1'),
  enabled boolean not null,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default clock_timestamp(),
  check ((org_id is null)<>(actor_id is null))
);
create index if not exists app_policies_latest on public.app_policies(app,(coalesce(org_id,actor_id)),id desc);
alter table public.app_policies enable row level security;
revoke all on public.app_policies from public,anon,authenticated,service_role;

create table if not exists public.report_filings (
  id uuid primary key default gen_random_uuid(),
  -- One copy per revision, whoever files it.
  version_id uuid not null unique references public.work_product_versions(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  approval_id uuid not null references public.work_product_review_events(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  grant_id uuid not null,
  -- The account, folder, people with access, file name and the Drive ID reserved for this copy.
  destination jsonb not null,
  file_sha256 text not null check (file_sha256 ~ '^[a-f0-9]{64}$'),
  size integer not null check (size between 1 and 10485760),
  -- The exact reviewed file, base64. Held only until the filing ends.
  content text,
  checkpoint text not null,
  expires_at timestamptz not null,
  state text not null check (state in ('review','queued','dispatching','partial','filed','cancelled','expired','blocked')),
  reason text,
  lookup_only boolean not null default false,
  sent_at timestamptz,
  -- An earlier send of this same copy had no answer.
  resent boolean not null default false,
  job_id uuid unique,
  receipt jsonb,
  events jsonb not null default '[]',
  updated_at timestamptz not null default clock_timestamp(),
  check ((state='filed')=(receipt is not null)),
  check (content is not null or state in ('filed','cancelled','expired','blocked'))
);
create index if not exists report_filings_actor on public.report_filings(actor_id,updated_at desc);
alter table public.report_filings enable row level security;
revoke all on public.report_filings from public,anon,authenticated,service_role;

-- Pass p_lock before protected work. The caller's transaction then finishes before the app is turned off, or sees it.
create or replace function public.app_enabled(p_org uuid,p_actor uuid,p_lock boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_lock then perform pg_advisory_xact_lock_shared(hashtextextended('app:'||coalesce(p_org,p_actor)::text,0)); end if;
  return coalesce((select enabled from public.app_policies where app='google-drive-filing@1'
    and coalesce(org_id,actor_id)=coalesce(p_org,p_actor) order by id desc limit 1),false);
end;
$$;
revoke all on function public.app_enabled(uuid,uuid,boolean) from public,anon,authenticated,service_role;

-- The connection the reviewer saw must still be theirs, turned on and allowed to create files.
create or replace function public.filing_connection_current(p_actor uuid,p_org uuid,p_grant uuid,p_destination jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.user_google_drive_tokens t where t.user_id=p_actor and t.org_id is not distinct from p_org
    and t.grant_id=p_grant and t.enabled and not t.read_only
    and not ('google_drive_create_file'=any(t.disabled_tools))
    and not ((p_destination->'folder'->>'is_new')::boolean and 'google_drive_create_folder'=any(t.disabled_tools))
    for share;
  return found;
end;
$$;
revoke all on function public.filing_connection_current(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function public.report_filing_checkpoint(f public.report_filings)
returns text language sql immutable set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array('file-report@1',f.id,f.actor_id,f.project_id,f.org_id,f.version_id,
    f.approval_id,f.grant_id,f.destination,f.file_sha256,f.size,extract(epoch from f.expires_at))::text,'UTF8')),'hex');
$$;
revoke all on function public.report_filing_checkpoint(public.report_filings) from public,anon,authenticated,service_role;

-- Checks the report, its approval and evidence, and that this person is the reviewer who approved it.
-- Passing the file hash also records the release, exactly as a download does.
create or replace function public.filing_report_current(
  p_actor uuid,p_org uuid,p_version uuid,p_approval uuid,p_evidence text,p_file text
) returns boolean language plpgsql security invoker set search_path='' as $$
declare
  product public.work_products%rowtype;
  address text;
  prepared jsonb;
begin
  select w.* into product from public.work_products w join public.work_product_versions v on v.work_product_id=w.id
    join public.projects p on p.id=w.project_id
    join public.work_product_review_events e on e.version_id=v.id and e.id=p_approval and e.actor_id=p_actor
    where v.id=p_version and p.org_id is not distinct from p_org;
  if not found then return false; end if;
  select email into address from auth.users where id=p_actor;
  prepared := public.authorize_work_product_approved_export(product.project_id,product.id,p_version,p_actor,address,
    p_approval,case when p_file is not null then p_evidence end,p_file);
  return p_file is not null or p_evidence is null or prepared->'approval'->>'evidence_sha256'=p_evidence;
exception
  -- A busy row is not a refusal. Let the caller try again.
  when raise_exception or no_data_found or insufficient_privilege then return false;
end;
$$;
revoke all on function public.filing_report_current(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;

create or replace function public.report_filings(p_actor uuid,p_org uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := p_data->>'action';
  address text;
  can_manage boolean := p_org is null;
  policy public.app_policies%rowtype;
  f public.report_filings%rowtype;
  event_name text;
  current_grant uuid;
begin
  select email into strict address from auth.users where id=p_actor;
  if p_org is not null then
    select m.role in ('owner','admin') into can_manage from public.org_members m join public.organizations o on o.id=m.org_id
      where m.org_id=p_org and m.user_id=p_actor and o.deleted_at is null and o.kind<>'personal' for share of m,o;
    if not found then raise no_data_found; end if;
  end if;

  -- An unanswered review keeps no copy. One that may have been sent keeps it, so the same file can be checked or resent.
  update public.report_filings set state=case when sent_at is null then 'expired' else 'partial' end,
      reason=case when sent_at is not null then 'missing' end,content=case when sent_at is not null then content end,updated_at=clock_timestamp(),
      events=events||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event','expired'))
    where actor_id=p_actor and state='review' and expires_at<=clock_timestamp();

  if op='policy' then
    if not can_manage then raise no_data_found; end if;
    perform pg_advisory_xact_lock(hashtextextended('app:'||coalesce(p_org,p_actor)::text,0));
    select * into policy from public.app_policies where app='google-drive-filing@1'
      and coalesce(org_id,actor_id)=coalesce(p_org,p_actor) order by id desc limit 1;
    if coalesce(policy.id,0) is distinct from (p_data->>'revision')::bigint then raise exception 'policy_changed'; end if;
    if coalesce(policy.enabled,false) is distinct from (p_data->>'enabled')::boolean then
      insert into public.app_policies(org_id,actor_id,app,enabled,changed_by)
        values(p_org,case when p_org is null then p_actor end,'google-drive-filing@1',(p_data->>'enabled')::boolean,p_actor);
    end if;
  elsif op='target' then
    -- What to render, before anything is asked of Google.
    if not public.app_enabled(p_org,p_actor,false) then raise exception 'app_off' using errcode='NW403'; end if;
    if not public.filing_report_current(p_actor,p_org,(p_data->>'version_id')::uuid,(p_data->>'approval_id')::uuid,null,null) then
      raise exception 'report_changed';
    end if;
    if exists(select 1 from public.report_filings where version_id=(p_data->>'version_id')::uuid
      and state in ('queued','dispatching','partial','filed')) then raise exception 'already_filing'; end if;
    return (select jsonb_build_object('project_id',w.project_id,'product_id',w.id) from public.work_product_versions v
      join public.work_products w on w.id=v.work_product_id where v.id=(p_data->>'version_id')::uuid);
  elsif op='prepare' then
    if not public.app_enabled(p_org,p_actor,true) then raise exception 'app_off' using errcode='NW403'; end if;
    f.version_id := (p_data->>'version_id')::uuid;
    -- Two tabs, or an old and a new reviewer, prepare in turn.
    perform pg_advisory_xact_lock(hashtextextended('filing:'||f.version_id::text,0));
    f.approval_id := (p_data->>'approval_id')::uuid;
    f.grant_id := (p_data->>'grant_id')::uuid;
    f.destination := p_data->'destination';
    if not public.filing_report_current(p_actor,p_org,f.version_id,f.approval_id,null,null) then raise exception 'report_changed'; end if;
    if not public.filing_connection_current(p_actor,p_org,f.grant_id,f.destination) then raise exception 'connection_changed'; end if;
    perform 1 from public.report_filings where version_id=f.version_id and state in ('queued','dispatching','partial','filed') for update;
    if found then raise exception 'already_filing'; end if;
    select w.project_id into f.project_id from public.work_product_versions v join public.work_products w on w.id=v.work_product_id
      where v.id=f.version_id;
    f.id := coalesce((select id from public.report_filings where version_id=f.version_id),gen_random_uuid());
    f.actor_id := p_actor;
    f.org_id := p_org;
    f.file_sha256 := p_data->>'file_sha256';
    f.size := (p_data->>'size')::integer;
    f.content := p_data->>'content';
    if encode(sha256(decode(f.content,'base64')),'hex') is distinct from f.file_sha256 then raise exception 'report_changed'; end if;
    f.expires_at := clock_timestamp()+interval '15 minutes';
    f.checkpoint := public.report_filing_checkpoint(f);
    insert into public.report_filings as t(id,version_id,project_id,org_id,approval_id,actor_id,grant_id,destination,file_sha256,
        size,content,checkpoint,expires_at,state,events)
      values(f.id,f.version_id,f.project_id,f.org_id,f.approval_id,f.actor_id,f.grant_id,f.destination,f.file_sha256,
        f.size,f.content,f.checkpoint,f.expires_at,'review',
        jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event','prepared','actor',p_actor)))
      on conflict(version_id) do update set project_id=excluded.project_id,org_id=excluded.org_id,approval_id=excluded.approval_id,
        actor_id=excluded.actor_id,grant_id=excluded.grant_id,destination=excluded.destination,file_sha256=excluded.file_sha256,
        size=excluded.size,content=excluded.content,checkpoint=excluded.checkpoint,expires_at=excluded.expires_at,state='review',
        reason=null,lookup_only=false,sent_at=null,resent=false,job_id=null,events=t.events||excluded.events,updated_at=clock_timestamp();
  elsif op in ('approve','cancel','check','renew') then
    if op in ('approve','renew') and not public.app_enabled(p_org,p_actor,true) then raise exception 'app_off' using errcode='NW403'; end if;
    select * into f from public.report_filings where id=(p_data->>'filing_id')::uuid and actor_id=p_actor
      and org_id is not distinct from p_org for update;
    if not found then raise no_data_found; end if;
    if f.checkpoint is distinct from p_data->>'checkpoint' then raise exception 'filing_changed'; end if;
    if op='approve' and f.state='review' then
      if f.expires_at<=clock_timestamp() or f.checkpoint is distinct from public.report_filing_checkpoint(f) then raise exception 'filing_changed'; end if;
      if not public.filing_report_current(p_actor,p_org,f.version_id,f.approval_id,f.destination->>'evidence_sha256',null) then
        raise exception 'report_changed';
      end if;
      if not public.filing_connection_current(p_actor,p_org,f.grant_id,f.destination) then raise exception 'connection_changed'; end if;
      f.state := 'queued';
      f.lookup_only := false;
      event_name := 'approved';
    elsif op='approve' and f.state in ('queued','dispatching','filed') then null; -- The same approval, sent twice.
    elsif op='cancel' and (f.state='review' or (f.state='queued' and not f.lookup_only)) then
      if f.sent_at is null then f.state := 'cancelled'; f.content := null;
      else f.state := 'partial'; f.reason := 'missing'; end if;
      event_name := 'cancelled';
    elsif op='cancel' and f.state='cancelled' then null;
    elsif op='check' and f.state='partial' then
      f.state := 'queued';
      f.lookup_only := true;
      event_name := 'check_requested';
    elsif op='renew' and f.state='partial' and f.reason='missing' then
      -- The same file, folder and reserved ID. Drive refuses a second file with that ID, so a late first copy cannot be doubled.
      select t.grant_id into current_grant from public.user_google_drive_tokens t where t.user_id=p_actor
        and t.org_id is not distinct from p_org and (t.grant_id=f.grant_id or t.account_email=f.destination->>'account');
      if current_grant is null then raise exception 'connection_changed'; end if;
      f.grant_id := current_grant;
      f.expires_at := clock_timestamp()+interval '15 minutes';
      f.checkpoint := public.report_filing_checkpoint(f);
      f.state := 'review';
      f.resent := true;
      event_name := 'prepared';
    else raise exception 'filing_changed';
    end if;
    if event_name is not null then
      if f.state='queued' then
        f.reason := null;
        f.job_id := gen_random_uuid();
        insert into public.db_jobs(id,kind,payload,max_attempts) values(f.job_id,'report.file','{}',3);
      end if;
      update public.report_filings set state=f.state,reason=f.reason,lookup_only=f.lookup_only,resent=f.resent,content=f.content,job_id=f.job_id,
        grant_id=f.grant_id,expires_at=f.expires_at,checkpoint=f.checkpoint,updated_at=clock_timestamp(),
        events=events||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event',event_name,'actor',p_actor)) where id=f.id;
    end if;
  elsif op<>'list' then raise exception 'invalid_filing_action' using errcode='22023';
  end if;

  select * into policy from public.app_policies where app='google-drive-filing@1'
    and coalesce(org_id,actor_id)=coalesce(p_org,p_actor) order by id desc limit 1;
  return jsonb_build_object(
    'policy',jsonb_build_object('enabled',coalesce(policy.enabled,false),'revision',coalesce(policy.id,0),'can_manage',can_manage,
      'changed_at',policy.changed_at,'changed_by',case when can_manage then (select email from auth.users where id=policy.changed_by) end),
    'reports',array(select jsonb_build_object('version_id',v.id,'product_id',w.id,'project_id',p.id,'title',v.title,'revision',v.revision,
        'matter',p.name,'approval_id',e.id,'approved_at',e.created_at,
        'ready',coalesce(w.current_version_id=v.id and last_event.id=e.id and e.action='approve' and r.user_id=p_actor and r.assigned_at<=e.created_at
          and public.read_work_product_notice_evidence_status(p.id,p_actor,address,v.id)='current',false),
        'filing',case when t.actor_id=p_actor then jsonb_build_object('id',t.id,'state',t.state,'reason',t.reason,'checkpoint',t.checkpoint,
          'expires_at',t.expires_at,'destination',t.destination-'evidence_sha256'-'file_id','file_sha256',t.file_sha256,'size',t.size,
          'checking',t.lookup_only and t.state='queued','resend',t.resent,'receipt',t.receipt,
          'events',(select coalesce(jsonb_agg(value-'actor' order by n desc),'[]') from jsonb_array_elements(t.events) with ordinality x(value,n)
            where n>jsonb_array_length(t.events)-20)) end,
        'filed_by_other',t.actor_id is distinct from p_actor and t.state in ('queued','dispatching','partial','filed'))
      from public.work_product_versions v join public.work_products w on w.id=v.work_product_id
        join public.projects p on p.id=w.project_id
        cross join lateral (select l.id from public.work_product_review_events l where l.version_id=v.id order by l.position desc limit 1) last_event
        left join public.report_filings t on t.version_id=v.id
        join public.work_product_review_events e on e.id=case when t.actor_id=p_actor and t.state not in ('cancelled','expired','blocked')
          then t.approval_id else last_event.id end
        left join public.work_product_reviewers r on r.project_id=p.id
      where p.org_id is not distinct from p_org and p.archived_at is null
        and (t.actor_id=p_actor or (w.current_version_id=v.id and e.action='approve' and e.actor_id=p_actor))
        and coalesce(public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,address),'') in ('owner','editor')
      order by coalesce(t.state in ('partial','review','queued','dispatching') and t.actor_id=p_actor,false) desc,
        coalesce(t.updated_at,e.created_at) desc limit 20));
end;
$$;
revoke all on function public.report_filings(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.report_filings(uuid,uuid,jsonb) to service_role;

-- Each call is one transaction of the worker that holds the claim. Only 'intent' releases the file.
create or replace function public.report_filing_step(
  p_job uuid,p_attempt integer,p_claimed_at timestamptz,p_phase text,p_data jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  j public.db_jobs%rowtype;
  f public.report_filings%rowtype;
  event_name text;
  result jsonb;
begin
  select * into j from public.db_jobs where id=p_job and kind='report.file' and status='running'
    and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return null; end if;
  select * into f from public.report_filings where job_id=j.id and state in ('queued','dispatching');
  if not found then return null; end if;
  if j.claimed_at<=clock_timestamp()-interval '600 seconds' then raise exception 'expired_filing_claim'; end if;
  if p_phase='intent' and not public.app_enabled(f.org_id,f.actor_id,true) then
    p_phase := 'refuse';
    p_data := '{"reason":"app_off"}';
  end if;
  -- Take the filing after the policy lock, in the same order as a decision.
  select * into f from public.report_filings where id=f.id and job_id=j.id and state in ('queued','dispatching') for update;
  if not found then return null; end if;

  if p_phase='inspect' then
    return jsonb_build_object('id',f.id,'actor_id',f.actor_id,'org_id',f.org_id,'grant_id',f.grant_id,'destination',f.destination,
      'file_sha256',f.file_sha256,'check_only',f.lookup_only or f.state='dispatching');
  elsif p_phase='intent' and f.state='queued' and not f.lookup_only then
    if f.expires_at<=clock_timestamp() then
      f.state := 'expired';
    elsif f.checkpoint is distinct from public.report_filing_checkpoint(f)
      or not public.filing_report_current(f.actor_id,f.org_id,f.version_id,f.approval_id,f.destination->>'evidence_sha256',f.file_sha256) then
      f.state := 'blocked';
      f.reason := 'report_changed';
    elsif not public.filing_connection_current(f.actor_id,f.org_id,f.grant_id,f.destination) then
      f.state := 'blocked';
      f.reason := 'connection_changed';
    else
      f.state := 'dispatching';
      f.sent_at := coalesce(f.sent_at,clock_timestamp());
      result := jsonb_build_object('content',f.content);
    end if;
    event_name := case f.state when 'dispatching' then 'sending' else f.state end;
  elsif p_phase='record' and p_data->>'file_id'=f.destination->>'file_id' and p_data->>'sha256'=f.file_sha256 then
    f.state := 'filed';
    f.reason := null;
    f.receipt := p_data||jsonb_build_object('at',clock_timestamp());
    event_name := 'filed';
  elsif p_phase='pause' and p_data->>'reason' in ('unknown','missing','mismatch','connection_changed') then
    f.state := 'partial';
    f.reason := p_data->>'reason';
    event_name := case f.reason when 'missing' then 'not_found' else 'outcome_unknown' end;
  elsif p_phase='refuse' and p_data->>'reason' in ('app_off','folder_changed','connection_changed','rejected') then
    -- Google confirmed it stored nothing, or nothing was sent.
    f.state := 'blocked';
    f.reason := p_data->>'reason';
    event_name := 'blocked';
  else raise exception 'invalid_filing_step';
  end if;
  -- A resend that stops before it leaves must not forget that the first copy may exist.
  if f.state in ('blocked','expired') and f.resent then
    f.state := 'partial';
    f.reason := 'missing';
  end if;
  update public.report_filings set state=f.state,reason=f.reason,sent_at=f.sent_at,receipt=f.receipt,updated_at=clock_timestamp(),
    content=case when f.state in ('dispatching','partial') then content end,
    events=events||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('at',clock_timestamp(),'event',event_name,'reason',f.reason))) where id=f.id;
  return result;
end;
$$;
revoke all on function public.report_filing_step(uuid,integer,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.report_filing_step(uuid,integer,timestamptz,text,jsonb) to service_role;

-- A job that runs out of attempts never leaves a filing looking busy.
create or replace function public.failed_report_filing() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.report_filings set updated_at=clock_timestamp(),
      state=case when sent_at is null then 'blocked' else 'partial' end,
      reason=case when sent_at is null then 'worker_failed' else 'unknown' end,
      content=case when sent_at is not null then content end,
      events=events||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event','worker_failed'))
    where job_id=new.id and state in ('queued','dispatching');
  return new;
end;
$$;
revoke all on function public.failed_report_filing() from public,anon,authenticated,service_role;
drop trigger if exists failed_report_filing on public.db_jobs;
create trigger failed_report_filing after update of status on public.db_jobs
  for each row when (new.kind='report.file' and new.status='failed') execute function public.failed_report_filing();
