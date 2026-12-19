-- Migration date: 2026-12-19
-- A private draft is never a queue payload. The bounded trail contains only outcomes.
create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  request_id uuid not null,
  definition jsonb not null,
  input jsonb not null,
  original_digest text not null,
  status text not null check (status in ('queued','running','review','partial','failed','cancelled','completed')),
  revision integer not null default 1 check (revision between 1 and 5),
  job_id uuid not null unique,
  checkpoint text,
  review_until timestamptz,
  memo_id uuid,
  events jsonb not null default '[]',
  created_at timestamptz not null default clock_timestamp(),
  unique (actor_id, project_id, request_id)
);
create index if not exists agent_runs_history on public.agent_runs(actor_id,project_id,created_at desc,id desc);
alter table public.agent_runs enable row level security;
revoke all on public.agent_runs from public, anon, authenticated, service_role;

-- Both the worker and the decision transaction resolve the complete source set.
-- Never accept source text from the browser or copy text to the run trail.
create or replace function public.research_run_sources(draft jsonb, catalog jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  with selected as (
    select passage, ord from jsonb_array_elements(catalog) with ordinality as s(passage,ord)
    where passage->>'version_id' = draft->>'version_id'
      and passage->>'effective_from' <= draft->>'as_of' and draft->>'as_of' < passage->>'effective_until'
  )
  select case when jsonb_agg(jsonb_build_object('source_id',passage->>'source_id',
    'version_id',passage->>'version_id','section_id',passage->>'section_id',
    'content_sha256',encode(sha256(convert_to(passage->>'text','UTF8')),'hex')) order by ord) = draft->'evidence'
    and bool_and(passage->>'content_sha256' = encode(sha256(convert_to(passage->>'text','UTF8')),'hex'))
    then jsonb_agg(passage order by ord) end from selected;
$$;
revoke all on function public.research_run_sources(jsonb,jsonb) from public,anon,authenticated;

-- The queue's own failure sweep also reaches this trigger if a worker dies on its last claim.
create or replace function public.record_research_attempt() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_runs set status = case new.status when 'pending' then 'queued' else new.status end,
    events = events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'revision',revision,
      'attempt',new.attempts,'event',case new.status when 'running' then 'checking'
        when 'pending' then 'rescheduled' else 'worker_failed' end))
  where job_id = new.id and status in ('queued','running');
  return new;
end;
$$;
revoke all on function public.record_research_attempt() from public,anon,authenticated;
drop trigger if exists record_research_attempt on public.db_jobs;
create trigger record_research_attempt after update of status on public.db_jobs
  for each row when (new.kind='research.run' and new.status in ('running','failed','pending'))
  execute function public.record_research_attempt();

-- Include the entire resolved source metadata as well as the ordered content hashes.
create or replace function public.research_checkpoint(r public.agent_runs, sources jsonb)
returns text language sql immutable strict set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_array(r.id,r.actor_id,r.org_id,r.project_id,
    r.revision,r.definition,r.input,sources)::text,'UTF8')),'hex');
$$;
revoke all on function public.research_checkpoint(public.agent_runs,jsonb) from public,anon,authenticated;

create or replace function public.check_research_run(
  p_job uuid, p_attempt integer, p_claimed_at timestamptz, p_project uuid, p_catalog jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.db_jobs%rowtype;
  r public.agent_runs%rowtype;
  project public.projects%rowtype;
  sources jsonb;
  outcome text;
  gate text;
begin
  select * into job from public.db_jobs where id=p_job and kind='research.run' and status='running'
    and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return; end if;
  select * into r from public.agent_runs where job_id=job.id and status='running' for update;
  if not found then return; end if;
  select * into project from public.projects where id=r.project_id for share;
  if job.claimed_at <= clock_timestamp()-interval '600 seconds' then
    raise exception 'expired_run_claim';
  end if;
  if r.project_id is distinct from p_project or project.org_id is distinct from r.org_id
    or coalesce(public.project_access_role(project.id, project.user_id, project.org_id, r.actor_id::text,
        (select email from auth.users where id=r.actor_id)), '') not in ('owner','editor') then
    outcome := 'access_changed';
  else
    sources := public.research_run_sources(r.input,p_catalog);
    if r.definition->>'policy' is distinct from 'research-review@1' or sources is null then
      outcome := 'source_changed';
    else
      outcome := 'checked';
      gate := public.research_checkpoint(r,sources);
    end if;
  end if;
  update public.agent_runs set status=case when gate is null then 'partial' else 'review' end,
    checkpoint=gate,review_until=case when gate is not null then clock_timestamp()+interval '30 minutes' end,
    events=events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'revision',revision,
      'event',outcome,'attempt',p_attempt))
    where id=r.id;
end;
$$;
revoke all on function public.check_research_run(uuid,integer,timestamptz,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.check_research_run(uuid,integer,timestamptz,uuid,jsonb) to service_role;

create or replace function public.research_run(
  p_project uuid, p_actor uuid, p_action text, p_id uuid, p_data jsonb, p_catalog jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  project public.projects%rowtype;
  actor_email text;
  r public.agent_runs%rowtype;
  draft jsonb;
  fingerprint text;
  sources jsonb;
  snapshot jsonb;
  event_name text;
  definition_v1 constant jsonb := '{"workflow":"research-memo@1","agent":"research@1","skill":"pin-sources@1",
    "policy":"research-review@1","provider":null,"model":null,"tokens":0,"cost":0}';
begin
  -- Lock the run before the Matter, matching the worker. A waiting read or decision
  -- must not hold up a role change. Resolve current authority after that wait.
  if p_action not in ('start','list') then
    select * into strict r from public.agent_runs where id=p_id and actor_id=p_actor and project_id=p_project
      and definition=definition_v1 for update;
  end if;
  select * into project from public.projects where id=p_project for share;
  if r.id is not null and r.org_id is distinct from project.org_id then raise no_data_found; end if;
  select email into actor_email from auth.users where id=p_actor;
  if not found or project.id is null or coalesce(public.project_access_role(
    project.id,project.user_id,project.org_id,p_actor::text,actor_email),'') not in ('editor','owner') then
    raise no_data_found;
  end if;
  if p_action='list' then
    return (select coalesce(jsonb_agg(summary order by created_at desc,id desc),'[]') from (
      select id,status,created_at,input->>'question' as question from public.agent_runs
      where actor_id=p_actor and project_id=p_project and org_id is not distinct from project.org_id
        and definition=definition_v1 order by created_at desc,id desc limit 25
    ) summary);
  elsif p_action='start' then
    draft := p_data - 'id';
    if public.research_run_sources(draft,p_catalog) is null then raise exception 'source_changed'; end if;
    fingerprint := encode(sha256(convert_to(draft::text,'UTF8')),'hex');
    insert into public.agent_runs(actor_id,project_id,org_id,request_id,definition,input,original_digest,status,job_id)
      values (p_actor,p_project,project.org_id,(p_data->>'id')::uuid,definition_v1,draft,fingerprint,'queued',gen_random_uuid())
      on conflict (actor_id,project_id,request_id) do nothing returning * into r;
    if found then
      event_name := 'started';
    else
      select * into strict r from public.agent_runs where actor_id=p_actor and project_id=p_project
        and request_id=(p_data->>'id')::uuid and org_id is not distinct from project.org_id and definition=definition_v1;
      if r.original_digest <> fingerprint then raise exception 'request_conflict'; end if;
    end if;
  else
    if p_action='read' then null;
    elsif r.revision is distinct from (p_data->>'revision')::integer then raise exception 'stale_revision';
    elsif p_action='cancel' and r.status <> 'completed' then
      if r.status <> 'cancelled' then
        r.status := 'cancelled';
        r.checkpoint := null;
        event_name := 'cancelled';
      end if;
    elsif p_action='approve' and r.status in ('review','completed')
      and r.checkpoint is not null and r.checkpoint=p_data->>'checkpoint' then
      if r.status='review' then
        sources := public.research_run_sources(r.input,p_catalog);
        if public.research_checkpoint(r,sources) is distinct from r.checkpoint
          or r.review_until is null or r.review_until <= clock_timestamp() then
          r.status := 'partial';
          r.checkpoint := null;
          event_name := case when r.review_until <= clock_timestamp() then 'expired' else 'source_changed' end;
        else
          snapshot := sources->0;
          if jsonb_array_length(sources)>1 then
            snapshot := snapshot || jsonb_build_object('supporting_passages',sources-0);
          end if;
          r.memo_id := gen_random_uuid();
          perform public.save_research_memo(p_project,p_actor,actor_email,
            r.input || jsonb_build_object('id',r.memo_id,'passage',snapshot));
          r.status := 'completed';
          event_name := 'approved';
        end if;
      end if;
    elsif r.revision < 5 and (
      (p_action='revise' and r.status='review' and r.checkpoint=p_data->>'checkpoint')
      or (p_action='retry' and r.status in ('partial','failed'))) then
      if p_action='revise' then
        r.input := jsonb_set(r.input,'{finding}',p_data->'finding');
        event_name := 'revised';
      else event_name := 'retried'; end if;
      r.status := 'queued';
      r.job_id := gen_random_uuid();
      r.revision := r.revision + 1;
      r.checkpoint := null;
      r.review_until := null;
    else raise exception 'run_conflict';
    end if;
  end if;
  if event_name is not null then
    update public.agent_runs set status=r.status,input=r.input,revision=r.revision,checkpoint=r.checkpoint,
      review_until=r.review_until,job_id=r.job_id,memo_id=r.memo_id,
      events=r.events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'revision',r.revision,
        'event',event_name,'reviewer',p_actor,'checkpoint',p_data->>'checkpoint'))
      where id=r.id returning * into r;
    if r.status='queued' then
      insert into public.db_jobs(id,kind,payload,max_attempts)
        values(r.job_id,'research.run',jsonb_build_object('projectId',p_project),3);
    end if;
  end if;
  return jsonb_build_object('id',r.id,'status',r.status,'revision',r.revision,'created_at',r.created_at,
    'checkpoint',r.checkpoint,'review_until',r.review_until,'events',r.events,'input',r.input,
    'memo_id',r.memo_id,'passages',coalesce(public.research_run_sources(r.input,p_catalog),'[]'));
end;
$$;
revoke all on function public.research_run(uuid,uuid,text,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.research_run(uuid,uuid,text,uuid,jsonb,jsonb) to service_role;
