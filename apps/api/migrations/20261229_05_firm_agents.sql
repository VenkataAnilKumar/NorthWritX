-- Migration date: 2026-12-29
-- An editor's version shared with the firm. Each row is one submission and never changes its settings.
-- Private reviewer instructions, Matters and access are not part of it. Withdrawing the newest approved
-- release brings the one before it back to the listing.
create table if not exists public.agent_releases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  listing_id uuid not null,
  revision integer not null check (revision>0),
  source_preset uuid references public.agent_presets(id) on delete set null,
  name text not null check (length(name) between 3 and 80),
  summary text not null check (length(summary) between 10 and 300),
  minimum_days integer not null check (minimum_days between 0 and 999),
  team jsonb not null,
  state text not null default 'submitted' check (state in ('submitted','cancelled','rejected','approved','withdrawn')),
  submitted_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz not null default clock_timestamp(),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  reason text check (length(reason) between 3 and 200),
  unique (listing_id,revision)
);
create unique index if not exists agent_releases_open on public.agent_releases(listing_id) where state='submitted';
create unique index if not exists agent_releases_source on public.agent_releases(source_preset) where state in ('submitted','approved');
create index if not exists agent_releases_org on public.agent_releases(org_id,submitted_at desc);
alter table public.agent_releases enable row level security;
revoke all on public.agent_releases from public,anon,authenticated,service_role;
alter table public.agent_presets add column if not exists release_id uuid references public.agent_releases(id) on delete set null;
create index if not exists agent_presets_release on public.agent_presets(release_id) where release_id is not null;
alter table public.agent_version_events drop constraint if exists agent_version_events_event_check;
alter table public.agent_version_events add constraint agent_version_events_event_check
  check (event in ('released','rolled_back','suspended','resumed','retired','cloned','adopted'));

-- Callers hold a share lock on the organization first, so a withdrawal finishes before or after their work.
create or replace function public.notice_release_withdrawn(p_run uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.notice_agent_launches l
    join public.agent_preset_copies c on c.source_run=l.source_run
    join public.agent_presets v on v.id=c.preset_id
    join public.agent_releases f on f.id=v.release_id where l.run_id=p_run and f.state='withdrawn');
$$;
revoke all on function public.notice_release_withdrawn(uuid) from public,anon,authenticated,service_role;

create or replace function public.prepare_notice_run(
  p_job uuid,p_attempt integer,p_claimed_at timestamptz,p_report jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.db_jobs%rowtype;
  r public.agent_runs%rowtype;
  outcome text;
begin
  select * into j from public.db_jobs where id=p_job and kind='contract.notice'
    and status='running' and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return null; end if;
  select * into r from public.agent_runs where job_id=j.id and status='running'
    and definition->>'workflow'='contract-notice@1' for update;
  if not found then return null; end if;
  if j.claimed_at <= clock_timestamp()-interval '600 seconds' then raise exception 'expired_notice_claim'; end if;
  if not public.notice_run_evidence_current(r) then
    r.status := 'partial';
    outcome := 'scope_changed';
  elsif cardinality(public.agent_withdrawn(r.org_id,public.notice_requirements(r.input->'handoff'),true))>0 then
    -- Checked on load and again before the report is stored, so a withdrawal stops queued and running work.
    r.status := 'partial';
    outcome := 'agent_withdrawn';
  elsif public.notice_run_suspended(r.id,true) then
    r.status := 'partial';
    outcome := 'version_suspended';
  elsif public.notice_release_withdrawn(r.id) then
    r.status := 'partial';
    outcome := 'release_withdrawn';
  elsif p_report is null then
    return jsonb_build_object('id',r.id,'product_id',r.input->'product_id','version_id',r.input->'version_id',
      'finding',r.input->'finding','handoff',r.input->'handoff','goal',r.input->'goal');
  elsif r.input#>>'{handoff,critic}' is not null and p_report->>'verdict' in ('unsupported_claim','missing_schedule') then
    if p_report->>'request_id' is distinct from r.id::text then raise exception 'invalid_report'; end if;
    r.status := 'failed';
    outcome := p_report->>'verdict';
  else
    if r.input#>>'{handoff,critic}' is not null then
      if p_report->>'verdict' is distinct from 'passed'
          or p_report->>'critic' is distinct from r.input#>>'{handoff,critic}'
          or (p_report->>'critic'='completeness-critic@1' and r.input#>>'{finding,missing_schedule}' is not null)
          or j.attempts<>1 or r.revision>(r.input#>>'{handoff,max_passes}')::integer then
        raise exception 'invalid_critique';
      end if;
      p_report := p_report->'draft';
      r.events := r.events || jsonb_build_array(jsonb_build_object('event','critique_passed',
        'attempt',p_attempt,'revision',r.revision,'at',clock_timestamp()));
    end if;
    if p_report->>'request_id' is distinct from r.id::text then raise exception 'invalid_report'; end if;
    r.prepared_report := p_report;
    r.review_until := clock_timestamp()+interval '30 minutes';
    r.checkpoint := public.notice_run_checkpoint(r);
    r.status := 'review';
    outcome := 'prepared';
  end if;
  update public.agent_runs set status=r.status,prepared_report=r.prepared_report,
    review_until=r.review_until,checkpoint=r.checkpoint,events=r.events || jsonb_build_array(
      jsonb_build_object('event',outcome,'attempt',p_attempt,'revision',r.revision,'at',clock_timestamp()))
    where id=r.id;
  return null;
end;
$$;
revoke all on function public.prepare_notice_run(uuid,integer,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.prepare_notice_run(uuid,integer,timestamptz,jsonb) to service_role;

create or replace function public.contract_notice_run(
  p_project uuid,p_actor uuid,p_product uuid,p_version uuid,p_run uuid,p_action text,p_data jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.agent_runs%rowtype;
  project public.projects%rowtype;
  actor_email text;
  scope jsonb;
  handoff jsonb;
  team jsonb := p_data->'team';
  fingerprint text;
  event_name text;
  current_scope boolean;
  expired boolean;
  saved jsonb;
  withdrawn text[];
  suspended boolean;
  visible boolean;
  definition_v1 constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
begin
  if p_action not in ('start','delegate','list') then
    select * into strict r from public.agent_runs where id=p_run and actor_id=p_actor
      and project_id=p_project and definition=definition_v1 and input->>'product_id'=p_product::text
      and input->>'version_id'=p_version::text for update;
  end if;
  select * into strict project from public.projects where id=p_project for share;
  select email into strict actor_email from auth.users where id=p_actor;
  if (r.id is not null and r.org_id is distinct from project.org_id) or coalesce(public.project_access_role(
    project.id,project.user_id,project.org_id,p_actor::text,actor_email),'') not in ('owner','editor') then
    raise no_data_found;
  end if;
  if p_action='list' then
    return (select coalesce(jsonb_agg(item order by created_at desc,id desc),'[]') from (
      select id,status,created_at from public.agent_runs where project_id=p_project and actor_id=p_actor
        and org_id is not distinct from project.org_id and definition=definition_v1
        and input->>'product_id'=p_product::text and input->>'version_id'=p_version::text
        order by created_at desc,id desc limit 25
    ) item);
  end if;
  if p_action in ('start','delegate') then
    scope := jsonb_build_object('product_id',p_product,'version_id',p_version,'snapshot',p_data->'snapshot',
      'finding',p_data->'finding');
    if p_action='delegate' then
      if p_data->>'goal' is distinct from 'check_notice_ceiling' then raise exception 'unsupported_goal'; end if;
      handoff := jsonb_build_object('coordinator','master@1','evidence','evidence-review@1',
        'review',definition_v1->'agent','drafting','work-product-drafting@1','skill',definition_v1->'skill');
      -- These assignments become part of the request fingerprint and approval checkpoint.
      if team is not null then
        if jsonb_typeof(team) is distinct from 'object'
            or team->>'drafting' is null or team->>'drafting' not in ('work-product-drafting@1','findings-drafting@1')
            or team->>'critic' is null or team->>'critic' not in ('terms-critic@1','completeness-critic@1')
            or jsonb_typeof(team->'max_passes') is distinct from 'number'
            or team->>'max_passes' !~ '^[1-5]$'
            or (team ? 'comparison' and team->>'comparison' is distinct from 'notice-change@1')
            or team - array['drafting','critic','max_passes','comparison'] <> '{}'::jsonb then
          raise exception 'invalid_team';
        end if;
        handoff := handoff || team;
      end if;
      scope := scope || jsonb_build_object('goal',p_data->'goal','output','private_report','handoff',handoff);
    end if;
    fingerprint := encode(sha256(convert_to(scope::text,'UTF8')),'hex');
    insert into public.agent_runs(actor_id,project_id,org_id,request_id,definition,input,original_digest,status,job_id)
      values(p_actor,p_project,project.org_id,(p_data->>'request_id')::uuid,definition_v1,scope,fingerprint,'queued',gen_random_uuid())
      on conflict(actor_id,project_id,request_id) do nothing returning * into r;
    if found then
      -- Replaying a confirmed request returns the existing run. Only new work needs permission.
      perform public.require_agents(project.org_id,public.notice_requirements(handoff));
      event_name := case when handoff is null then 'confirmed' else 'delegated' end;
    else
      select * into strict r from public.agent_runs where actor_id=p_actor and project_id=p_project
        and request_id=(p_data->>'request_id')::uuid and org_id is not distinct from project.org_id;
      if r.definition<>definition_v1 or r.original_digest<>fingerprint then raise exception 'request_conflict'; end if;
    end if;
  end if;

  current_scope := public.notice_run_evidence_current(r);
  if p_action='retry' or (p_action='save' and r.status='review') then
    -- Leave the run unchanged. Restoring the agent inside the review window restores the decision.
    perform public.require_agents(project.org_id,public.notice_requirements(r.input->'handoff'));
    if public.notice_run_suspended(r.id,true) or public.notice_release_withdrawn(r.id) then raise exception 'version_unavailable' using errcode='NW423'; end if;
  end if;
  if p_action in ('start','delegate') and not current_scope then raise exception 'scope_changed';
  elsif p_action in ('read','start','delegate') then null;
  elsif r.revision is distinct from (p_data->>'revision')::integer then raise exception 'stale_revision';
  elsif p_action='cancel' and r.status<>'completed' then
    if r.status<>'cancelled' then
      r.status := 'cancelled';
      r.prepared_report := null;
      r.checkpoint := null;
      event_name := 'cancelled';
    end if;
  elsif p_action='save' and r.status in ('review','completed') and r.checkpoint=p_data->>'checkpoint' then
    if r.status='review' then
      if not current_scope or r.review_until<=clock_timestamp() or r.prepared_report is null
          or r.checkpoint is distinct from public.notice_run_checkpoint(r) then
        r.status := 'partial';
        r.checkpoint := null;
        r.prepared_report := null;
        event_name := case when r.review_until<=clock_timestamp() then 'expired' else 'scope_changed' end;
      else
        saved := public.save_work_product_notice_report(p_project,p_actor,actor_email,
          r.prepared_report,p_product,p_version,r.input->'snapshot');
        r.report_id := (saved->'work_product'->>'id')::uuid;
        r.prepared_report := null;
        r.status := 'completed';
        event_name := 'saved';
      end if;
    end if;
  elsif p_action='retry' and current_scope and
    r.revision<coalesce((r.input#>>'{handoff,max_passes}')::integer,5) and
    (r.events -> -1 ->> 'event') not in ('unsupported_claim','missing_schedule') and
    (r.status in ('failed','partial') or (r.status='review' and r.review_until<=clock_timestamp())) then
    r.revision := r.revision+1;
    r.job_id := gen_random_uuid();
    r.status := 'queued';
    r.prepared_report := null;
    r.review_until := null;
    r.checkpoint := null;
    event_name := 'retried';
  else raise exception 'run_conflict';
  end if;
  if event_name is not null then
    update public.agent_runs set status=r.status,job_id=r.job_id,revision=r.revision,prepared_report=r.prepared_report,
      review_until=r.review_until,checkpoint=r.checkpoint,report_id=r.report_id,
      events=r.events || jsonb_build_array(jsonb_build_object('event',event_name,'revision',r.revision,
        'at',clock_timestamp(),'actor',p_actor,'checkpoint',p_data->>'checkpoint'))
      where id=r.id returning * into r;
    if r.status='queued' then
      -- A configured pass consumes one job claim. Only the reviewer may spend another pass.
      insert into public.db_jobs(id,kind,max_attempts) values(r.job_id,'contract.notice',
        case when r.input#>>'{handoff,critic}' is not null then 1 else 3 end);
    end if;
  end if;
  expired := coalesce(r.status='review' and r.review_until<=clock_timestamp(),false);
  withdrawn := public.agent_withdrawn(project.org_id,public.notice_requirements(r.input->'handoff'),false);
  -- Withhold a prepared report on the same terms as changed evidence.
  suspended := public.notice_run_suspended(r.id,false);
  visible := current_scope and not expired and cardinality(withdrawn)=0 and not suspended
    and not public.notice_release_withdrawn(r.id);
  return jsonb_build_object('id',r.id,'created_at',r.created_at,'status',r.status,
    'revision',r.revision,'events',r.events,'handoff',r.input->'handoff','report_id',r.report_id,'current_scope',current_scope,
    'expired',expired,'withdrawn',to_jsonb(withdrawn),'suspended',suspended,
    'release_withdrawn',public.notice_release_withdrawn(r.id),
    'reviewer_instructions',case when visible and r.status='review' then
      (select v.workflow->>'instructions' from public.notice_agent_launches l
       join public.agent_preset_copies c on c.source_run=l.source_run
       join public.agent_presets v on v.id=c.preset_id where l.run_id=r.id) end,
    'review_until',r.review_until,'checkpoint',case when visible then r.checkpoint end,
    'finding',case when visible and r.status='review' then r.input->'finding' end,
    'report',case when visible and r.status='review' then r.prepared_report->>'body' end);
end;
$$;
revoke all on function public.contract_notice_run(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.contract_notice_run(uuid,uuid,uuid,uuid,uuid,text,jsonb) to service_role;

create or replace function public.private_notice_agents(p_project uuid,p_actor uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  matter public.projects%rowtype;
  original public.agent_runs%rowtype;
  setup public.notice_agents%rowtype;
  action text := p_data->>'action';
  source uuid := (p_data->>'source_run')::uuid;
  expected integer := (p_data->>'revision')::integer;
  result jsonb;
  finding jsonb;
  procedure_config jsonb;
  blocked boolean;
  excess integer;
  started uuid;
  contract constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
begin
  select * into strict matter from public.projects where id=p_project for share;
  if coalesce(public.project_access_role(p_project,matter.user_id,matter.org_id,p_actor::text,
    (select email from auth.users where id=p_actor)), '') not in ('owner','editor') then raise no_data_found; end if;
  if action='list' then
    return (select coalesce(jsonb_agg(row_data order by created_at desc),'[]'::jsonb)
      from (select r.id as source_run,r.created_at,
          case when r.status='review' then r.review_until end as private_until,a.revision,a.task,a.minimum_days,a.state,v.workflow,v.revision as preset_revision,
          case when (select f.state from public.agent_releases f where f.id=v.release_id)='withdrawn' then 'withdrawn'
            when v.retired_at is not null then 'retired' when v.suspended_at is not null then 'suspended' end as version_state,
          r.input->>'product_id' as product_id,r.input->>'version_id' as version_id
        from public.agent_runs r left join public.notice_agents a on a.source_run=r.id
        left join public.agent_preset_copies c on c.source_run=a.source_run
        left join public.agent_presets v on v.id=c.preset_id
        where r.project_id=p_project and r.actor_id=p_actor and r.org_id is not distinct from matter.org_id
          and r.definition=contract and (r.status='completed' or
            (r.status='review' and r.review_until>statement_timestamp() and c.source_run is not null))
          and not exists(select 1 from public.notice_agent_launches l where l.run_id=r.id)
        order by (a.source_run is not null) desc,r.created_at desc limit 50) row_data);
  end if;

  select * into strict original from public.agent_runs r where r.id=source and r.actor_id=p_actor
    and r.project_id=p_project and r.org_id is not distinct from matter.org_id and r.definition=contract
    and r.status in ('completed','review') and not exists(select 1 from public.notice_agent_launches l where l.run_id=r.id)
    for update;
  select * into setup from public.notice_agents where source_run=source for update;
  if expected is distinct from coalesce(setup.revision,0) then raise exception 'stale_setup'; end if;
  -- A private source can only enter through an explicit library copy with a
  -- checkpoint from the actor's full review. Listing never grants that right.
  if original.status='review' then
    if original.review_until is null or original.review_until<=clock_timestamp()
      or original.prepared_report is null or original.checkpoint is null
      or original.checkpoint is distinct from public.notice_run_checkpoint(original)
      then raise exception 'stale_review'; end if;
    if setup.source_run is null then
      if action<>'copy' or original.checkpoint is distinct from p_data->>'private_checkpoint'
        then raise exception 'review_required'; end if;
    elsif not exists(select 1 from public.agent_preset_copies where source_run=source) then
      raise no_data_found;
    end if;
  elsif p_data->>'private_checkpoint' is not null then
    raise exception 'review_changed';
  end if;
  if action='copy' and (expected is distinct from 0 or not public.notice_run_evidence_current(original))
    then raise exception 'stale_source'; end if;
  select v.workflow into procedure_config from public.agent_preset_copies c
    join public.agent_presets v on v.id=c.preset_id where c.source_run=source;
  -- A copy carries its preset's team, so agent_library checks that one.
  if action in ('save','test','enable','run') then
    perform public.require_agents(matter.org_id,
      public.notice_requirements(coalesce(procedure_config->'team',original.input->'handoff')));
    perform 1 from public.agent_presets v join public.agent_preset_copies c on c.preset_id=v.id
      where c.source_run=source for share of v;
    if exists(select 1 from public.agent_presets v join public.agent_preset_copies c on c.preset_id=v.id
      left join public.agent_releases f on f.id=v.release_id
      where c.source_run=source and (v.suspended_at is not null or v.retired_at is not null or f.state='withdrawn')) then
      raise exception 'version_unavailable' using errcode='NW423';
    end if;
  end if;
  if action in ('save','copy') then
    insert into public.notice_agents(source_run,revision,task,minimum_days,state)
      values(source,expected+1,p_data->>'task',(p_data->>'minimum_days')::integer,'draft')
      on conflict(source_run) do update set revision=excluded.revision,task=excluded.task,
        minimum_days=excluded.minimum_days,state='draft',updated_at=clock_timestamp()
      returning * into setup;
    return to_jsonb(setup);
  end if;
  if setup.source_run is null then raise no_data_found; end if;
  if action='disable' then
    update public.notice_agents set state='draft',revision=revision+1,updated_at=clock_timestamp()
      where source_run=source returning * into setup;
    return to_jsonb(setup);
  end if;
  if not public.notice_run_evidence_current(original) then raise exception 'evidence_changed'; end if;
  finding := original.input->'finding';
  excess := greatest(0,(finding->'amendment'->>'days')::integer-(finding->'rule'->>'ceiling_days')::integer);
  if excess is distinct from (finding->>'excess_days')::integer then raise exception 'inconsistent_evidence'; end if;
  blocked := coalesce(procedure_config#>>'{team,critic}',original.input#>>'{handoff,critic}','')='completeness-critic@1'
             and finding->>'missing_schedule' is not null;
  if action='test' and setup.state<>'active' then
    update public.notice_agents set state=case when not blocked and excess>=minimum_days then 'tested' else 'failed' end,
      updated_at=clock_timestamp() where source_run=source returning * into setup;
    return to_jsonb(setup)||jsonb_build_object('sample',finding);
  end if;
  if blocked or excess<setup.minimum_days then raise exception 'condition_failed'; end if;
  if action='enable' and setup.state='tested' then
    update public.notice_agents set state='active',updated_at=clock_timestamp() where source_run=source returning * into setup;
    return to_jsonb(setup);
  end if;
  if action='run' and setup.state='active' then
    perform pg_advisory_xact_lock(hashtextextended((p_data->>'request_id'),19));
    if exists(select 1 from public.agent_runs r where r.actor_id=p_actor and r.project_id=p_project
      and r.request_id=(p_data->>'request_id')::uuid and not exists(
        select 1 from public.notice_agent_launches l where l.run_id=r.id
          and l.source_run=source and l.revision=expected)) then raise exception 'request_conflict'; end if;
    result := public.contract_notice_run(p_project,p_actor,(original.input->>'product_id')::uuid,
      (original.input->>'version_id')::uuid,null,'delegate',jsonb_build_object(
        'request_id',p_data->>'request_id','goal','check_notice_ceiling','finding',finding,'snapshot',original.input->'snapshot')
        || case when procedure_config is not null then jsonb_build_object('team',procedure_config->'team')
           when original.input#>>'{handoff,critic}' is null then '{}'::jsonb
           else jsonb_build_object('team',jsonb_build_object(
             'drafting',original.input#>'{handoff,drafting}','critic',original.input#>'{handoff,critic}',
             'max_passes',original.input#>'{handoff,max_passes}')) end);
    started := (result->>'id')::uuid;
    if not exists(select 1 from public.notice_agent_launches l where l.run_id=started
      and l.source_run=source and l.revision=expected) then
      if result->>'status' is distinct from 'queued' or jsonb_array_length(result->'events')<>1 then
        raise exception 'request_conflict';
      end if;
      insert into public.notice_agent_launches(run_id,source_run,revision,minimum_days)
        values(started,source,expected,setup.minimum_days);
    end if;
    return to_jsonb(setup)||jsonb_build_object('run_id',started);
  end if;
  raise exception 'invalid_transition';
end;
$$;
revoke all on function public.private_notice_agents(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.private_notice_agents(uuid,uuid,jsonb) to service_role;

create or replace function public.agent_library(p_actor uuid,p_org uuid,p_memo uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := p_data->>'action';
  resource_key text := p_data->>'resource';
  installation public.agent_installations%rowtype;
  preset public.agent_presets%rowtype;
  active_revision integer;
  candidate jsonb := p_data->'input';
  trial jsonb := candidate->'sample';
  choices jsonb := candidate#>'{workflow,team}';
  outcome jsonb;
  policy_at integer;
  started timestamptz;
  source_id uuid;
  matter_id uuid;
  email_address text;
  memo_allowed boolean := false;
  overview jsonb;
  policy public.agent_policies%rowtype;
  release public.agent_releases%rowtype;
  next_policy text[];
  version_event text;
  source_revision integer;
  can_manage boolean := false;
  contract constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
  memo constant jsonb := '{"workflow":"research-ai@1","agent":"research@2","policy":"ontario-local@1","provider":"ollama","model":"qwen2.5:3b","max_output_tokens":112}';
begin
  select email into strict email_address from auth.users where id=p_actor;
  if op in ('policy','decide','withdraw_release') then
    -- Take the stronger lock first. Two administrators then wait in turn instead of deadlocking.
    perform 1 from public.organizations where id=p_org for no key update;
  end if;
  if p_org is not null then
    perform 1 from public.org_members m join public.organizations o on o.id=m.org_id
      where m.org_id=p_org and m.user_id=p_actor and o.deleted_at is null and o.kind<>'personal'
      for share of m,o;
    if not found then raise no_data_found; end if;
    select role in ('owner','admin') into can_manage from public.org_members where org_id=p_org and user_id=p_actor;
    if p_memo is not null then memo_allowed := public.routing_editor(p_memo,p_org,p_actor); end if;
  end if;
  if resource_key='research-ai@1' and not memo_allowed then raise no_data_found; end if;

  if op='policy' then
    if not can_manage then raise no_data_found; end if;
    select * into policy from public.agent_policies where org_id=p_org order by revision desc limit 1;
    if coalesce(policy.revision,0) is distinct from (p_data->>'policy_revision')::integer then raise exception 'stale_policy'; end if;
    next_policy := array(select distinct value from jsonb_array_elements_text(p_data->'withdrawn') order by value);
    -- Every change is a new row, so the table is also the history.
    if next_policy is distinct from coalesce(policy.withdrawn,'{}') then
      insert into public.agent_policies(org_id,revision,withdrawn,changed_by)
        values(p_org,coalesce(policy.revision,0)+1,next_policy,p_actor);
    end if;
  elsif op='install' then
    if resource_key='contract-notice@1' then perform public.require_agents(p_org,array['notice-report@1']); end if;
    insert into public.agent_installations as i(actor_id,org_id,resource) values(p_actor,p_org,resource_key)
    on conflict(actor_id,org_id,resource) do update
      set removed_at=null,installed_at=excluded.installed_at where i.removed_at is not null;
  elsif op='remove' then
    update public.agent_installations set removed_at=clock_timestamp()
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource=resource_key and removed_at is null;
  elsif op in ('suspend','resume','retire') then
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource='contract-notice@1' and removed_at is null for update;
    select * into strict preset from public.agent_presets
      where id=(p_data->>'preset_id')::uuid and installation_id=installation.id for update;
    -- An open draft never blocks these. Stopping a faulty version must always be possible.
    if preset.retired_at is not null or (op='suspend' and preset.suspended_at is not null)
      or (op='resume' and preset.suspended_at is null) then raise exception 'stale_version'; end if;
    if op='resume' then
      perform public.require_agents(p_org,case when preset.workflow is null then array['notice-report@1']
        else public.notice_requirements(preset.workflow->'team') end);
    end if;
    update public.agent_presets set
      suspended_at=case op when 'suspend' then clock_timestamp() when 'resume' then null else suspended_at end,
      retired_at=case when op='retire' then clock_timestamp() end where id=preset.id;
    version_event := case op when 'suspend' then 'suspended' when 'resume' then 'resumed' else 'retired' end;
  elsif op='submit' then
    if p_org is null then raise no_data_found; end if;
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id=p_org and resource='contract-notice@1' and removed_at is null for update;
    select * into strict preset from public.agent_presets
      where id=(p_data->>'preset_id')::uuid and installation_id=installation.id;
    if preset.suspended_at is not null or preset.retired_at is not null then
      raise exception 'version_unavailable' using errcode='NW423';
    end if;
    -- A colleague's setup is already shared. An early version without a team cannot be described.
    if preset.release_id is not null or preset.workflow is null then raise exception 'invalid_release'; end if;
    perform public.require_agents(p_org,public.notice_requirements(preset.workflow->'team'));
    insert into public.agent_releases(org_id,listing_id,revision,source_preset,name,summary,minimum_days,team,submitted_by)
      values(p_org,installation.id,coalesce((select max(f.revision) from public.agent_releases f where f.listing_id=installation.id),0)+1,
        preset.id,preset.name,p_data->>'summary',preset.minimum_days,preset.workflow->'team',p_actor);
  elsif op in ('decide','withdraw_release','cancel_release') then
    select * into strict release from public.agent_releases
      where id=(p_data->>'release_id')::uuid and org_id=p_org for update;
    -- The author may take back a submission. Only an administrator decides what the firm can use.
    if op='cancel_release' then
      if release.submitted_by is distinct from p_actor then raise no_data_found; end if;
    elsif not can_manage then raise no_data_found;
    end if;
    if release.state<>(case when op='withdraw_release' then 'approved' else 'submitted' end) then raise exception 'stale_release'; end if;
    if p_data->>'decision'='approve' then
      perform public.require_agents(p_org,public.notice_requirements(release.team));
    end if;
    update public.agent_releases set decided_by=p_actor,decided_at=clock_timestamp(),reason=p_data->>'reason',
      state=case when op='cancel_release' then 'cancelled' when op='withdraw_release' then 'withdrawn'
        when p_data->>'decision'='approve' then 'approved' else 'rejected' end where id=release.id;
  elsif op='evaluate' then
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource='contract-notice@1' and removed_at is null for update;
    select coalesce(max(revision),0) into policy_at from public.agent_policies where org_id=p_org;
    for source_id in select distinct value::uuid from jsonb_array_elements_text(p_data->'preset_ids') loop
      select * into strict preset from public.agent_presets where id=source_id and installation_id=installation.id;
      started := clock_timestamp();
      choices := coalesce(preset.workflow->'team','{}');
      -- A version with a withdrawn part cannot prepare anything, whatever the terms.
      select jsonb_agg(jsonb_build_object('id',e->>'id')||case
          when cardinality(public.agent_withdrawn(p_org,case when preset.workflow is null then array['notice-report@1']
            else public.notice_requirements(choices) end,false))>0 then '{"status":"withdrawn","excess":null,"delta":null}'
          else public.notice_sample_result(preset.minimum_days,choices,e) end order by n)
        into outcome from jsonb_array_elements(public.notice_examples()) with ordinality x(e,n);
      -- Versions compared together share one time.
      insert into public.agent_evaluations(preset_id,example_set,policy_revision,results,elapsed_ms,at)
        values(preset.id,'notice-examples@1',policy_at,outcome,extract(epoch from clock_timestamp()-started)*1000,now())
        on conflict(preset_id,example_set,policy_revision) do update set at=excluded.at;
    end loop;
    source_id := null;
  elsif op in ('draft','test','discard','save','restore','clone','copy','adopt') then
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource='contract-notice@1' and removed_at is null for update;
    select coalesce(max(revision),0) into active_revision from public.agent_presets
      where installation_id=installation.id;
    if active_revision is distinct from (p_data->>'revision')::integer then raise exception 'stale_preset'; end if;
    -- The installation lock serializes tests, edits, activation and restore.
    -- Issue a new ID on every edit or test. Only the stored tested input can become a version.
    if installation.builder_draft->>'id' is distinct from p_data->>'draft_id' then
      raise exception 'stale_draft';
    end if;
    if op in ('draft','test') then
      if jsonb_typeof(candidate) is distinct from 'object' or choices is null or trial is null
        or (candidate - array['name','minimum_days','sample','workflow']) <> '{}'::jsonb
        or ((candidate->'workflow') - array['instructions','team']) <> '{}'::jsonb
        or (choices - array['drafting','critic','max_passes','comparison']) <> '{}'::jsonb
        or (trial - array['original','amended','ceiling','missing_schedule']) <> '{}'::jsonb
        or coalesce(length(candidate->>'name'),0) not between 3 and 80
        or coalesce(length(candidate#>>'{workflow,instructions}'),501)>500
        or coalesce(candidate->>'minimum_days','') !~ '^[0-9]{1,3}$'
        or coalesce(choices->>'drafting','') not in ('findings-drafting@1','work-product-drafting@1')
        or coalesce(choices->>'critic','') not in ('terms-critic@1','completeness-critic@1')
        or coalesce(choices->>'max_passes','') !~ '^[1-5]$'
        or (choices ? 'comparison' and choices->>'comparison' is distinct from 'notice-change@1')
        or coalesce(trial->>'original','') !~ '^[1-9][0-9]{0,2}$'
        or coalesce(trial->>'amended','') !~ '^[1-9][0-9]{0,2}$'
        or coalesce(trial->>'ceiling','') !~ '^[1-9][0-9]{0,2}$'
        or jsonb_typeof(trial->'missing_schedule') is distinct from 'boolean' then
        raise exception 'invalid_builder_input';
      end if;
      -- A draft may keep a withdrawn choice so the editor can replace it. It cannot pass a test.
      if op='test' then
        perform public.require_agents(p_org,public.notice_requirements(choices));
        outcome := public.notice_sample_result((candidate->>'minimum_days')::integer,choices,trial);
      end if;
      update public.agent_installations set builder_draft=candidate ||
        jsonb_build_object('id',gen_random_uuid(),'result',outcome) where id=installation.id;
    elsif op in ('save','discard') then
      if installation.builder_draft is null then raise exception 'missing_draft'; end if;
      if op='save' then
        candidate := installation.builder_draft;
        perform public.require_agents(p_org,public.notice_requirements(candidate#>'{workflow,team}'));
        if candidate#>>'{result,status}' is distinct from 'passed' then raise exception 'test_required'; end if;
        insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow)
          values(installation.id,candidate->>'name',(candidate->>'minimum_days')::integer,active_revision+1,candidate->'workflow')
          returning * into preset;
        version_event := 'released';
        outcome := (candidate->'result')||jsonb_build_object('sample',candidate->'sample');
      end if;
      update public.agent_installations set builder_draft=null where id=installation.id;
    elsif op='adopt' then
      select f.* into strict release from public.agent_releases f
        where f.id=(p_data->>'release_id')::uuid and f.org_id=p_org and f.listing_id<>installation.id;
      -- Only the newest approved release is offered.
      if release.id is distinct from (select f.id from public.agent_releases f
        where f.listing_id=release.listing_id and f.state='approved' order by f.revision desc limit 1) then raise exception 'stale_release'; end if;
      perform public.require_agents(p_org,public.notice_requirements(release.team));
      insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow,release_id)
        values(installation.id,release.name,release.minimum_days,active_revision+1,
          jsonb_build_object('instructions','','team',release.team),release.id) returning * into preset;
      source_revision := release.revision;
      version_event := 'adopted';
    else
      select * into strict preset from public.agent_presets
        where id=(p_data->>'preset_id')::uuid and installation_id=installation.id;
      -- Resume a suspended version instead, so its history shows who lifted the stop.
      if op in ('restore','copy') and preset.suspended_at is not null
        or op='copy' and preset.retired_at is not null
        or exists(select 1 from public.agent_releases f where f.id=preset.release_id and f.state='withdrawn') then
        raise exception 'version_unavailable' using errcode='NW423';
      end if;
      if op='clone' then
        -- Settings only. The new draft needs its own test and carries no Matter, grant or approval.
        update public.agent_installations set builder_draft=jsonb_build_object('id',gen_random_uuid(),
          'name',left('Copy of '||preset.name,80),'minimum_days',preset.minimum_days,'result',null,
          'workflow',coalesce(preset.workflow,'{"instructions":"","team":{"drafting":"work-product-drafting@1","critic":"terms-critic@1","max_passes":3}}'),
          'sample','{"original":30,"amended":47,"ceiling":45,"missing_schedule":false}'::jsonb) where id=installation.id;
        version_event := 'cloned';
      elsif op='restore' then
        perform public.require_agents(p_org,case when preset.workflow is null then array['notice-report@1']
          else public.notice_requirements(preset.workflow->'team') end);
        insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow,release_id)
          values(installation.id,preset.name,preset.minimum_days,active_revision+1,preset.workflow,preset.release_id)
          returning id into source_id;
        source_revision := preset.revision;
        preset.id := source_id;
        version_event := 'rolled_back';
      else
        if preset.revision<>active_revision then raise exception 'stale_preset'; end if;
        source_id := (p_data->>'source_run')::uuid;
        select project_id,coalesce(preset.workflow->'team',input->'handoff') into strict matter_id,choices
          from public.agent_runs where id=source_id
          and actor_id=p_actor and org_id is not distinct from p_org and definition=contract;
        perform public.require_agents(p_org,public.notice_requirements(choices));
        -- Recheck the actor, edit rights, review state and evidence. Revision zero
        -- refuses to overwrite an existing setup. The new draft needs a real test.
        perform public.private_notice_agents(matter_id,p_actor,jsonb_build_object(
          'action','copy','source_run',source_id,'private_checkpoint',p_data->>'private_checkpoint',
          'revision',0,'task',preset.name,'minimum_days',preset.minimum_days));
        insert into public.agent_preset_copies(source_run,preset_id) values(source_id,preset.id);
      end if;
    end if;
  elsif op<>'list' then raise exception 'invalid_action';
  end if;
  if version_event is not null then
    insert into public.agent_version_events(installation_id,preset_id,actor_id,event,source_revision,reason,test,policy_revision)
      values(installation.id,preset.id,p_actor,version_event,source_revision,p_data->>'reason',outcome,
        coalesce((select max(l.revision) from public.agent_policies l where l.org_id=p_org),0));
  end if;

  -- Apply the same role and exact definition checks as matter_agent_runs.
  -- Select only navigation metadata, never excerpts, checkpoint tokens or prompts.
  with visible as (
    select r.id,r.project_id,p.name as matter,r.created_at,r.status,r.review_until,
      r.checkpoint is not null and r.status='review' and r.review_until>statement_timestamp() as pending,
      case when r.definition=contract then 'contract' else 'memo' end as agent,
      case when r.definition=contract then r.input->>'product_id' end as product_id,
      case when r.definition=contract then r.input->>'version_id' end as version_id
    from public.agent_runs r join public.projects p on p.id=r.project_id
    where r.actor_id=p_actor and r.org_id is not distinct from p_org and p.org_id is not distinct from p_org
      and (r.definition=contract or (memo_allowed and r.project_id=p_memo and r.definition=memo))
      and public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,email_address) in ('owner','editor')
  )
  select jsonb_build_object(
    'recent',array(select to_jsonb(v) from visible v order by created_at desc,id desc limit 10),
    'pending',array(select to_jsonb(v) from visible v where pending order by review_until,id limit 10),
    'pending_count',(select count(*) from visible where pending),
    'private_sources',array(select to_jsonb(v) from visible v where agent='contract' and pending
      and not exists(select 1 from public.notice_agents n where n.source_run=v.id)
      and not exists(select 1 from public.notice_agent_launches l where l.run_id=v.id)
      order by created_at desc,id desc limit 25),
    'sources',array(select to_jsonb(v) from visible v where agent='contract' and status='completed'
      and not exists(select 1 from public.notice_agents n where n.source_run=v.id)
      and not exists(select 1 from public.notice_agent_launches l where l.run_id=v.id)
      order by created_at desc,id desc limit 25)
  ) into overview;
  select * into policy from public.agent_policies where org_id=p_org order by revision desc limit 1;
  return overview || jsonb_build_object(
    'policy',jsonb_build_object('revision',coalesce(policy.revision,0),'withdrawn',to_jsonb(coalesce(policy.withdrawn,'{}')),
      'can_manage',can_manage,
      'history',case when can_manage then to_jsonb(array(select to_jsonb(h) from (
        select l.revision,l.withdrawn,l.changed_at,u.email as changed_by from public.agent_policies l
          left join auth.users u on u.id=l.changed_by where l.org_id=p_org order by l.revision desc limit 11) h)) end),
    'memo_project',case when memo_allowed then p_memo end,
    'installed',array(select resource from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org and removed_at is null
        and (resource='contract-notice@1' or memo_allowed) order by resource),
    'draft',(select builder_draft from public.agent_installations i where i.actor_id=p_actor
      and i.org_id is not distinct from p_org and i.resource='contract-notice@1' and i.removed_at is null),
    'versions',array(select jsonb_build_object('id',v.id,'name',v.name,'minimum_days',v.minimum_days,'revision',v.revision,'workflow',v.workflow,
        'created_at',v.created_at,'shared',v.release_id is not null,'state',case
          when (select f.state from public.agent_releases f where f.id=v.release_id)='withdrawn' then 'withdrawn'
          when v.retired_at is not null then 'retired'
          when v.suspended_at is not null then 'suspended' else 'released' end,
        'runs',(select jsonb_build_object('started',count(*),
            'prepared',count(*) filter (where r.events @> '[{"event":"prepared"}]'),
            'rejected',count(*) filter (where r.events @> '[{"event":"missing_schedule"}]' or r.events @> '[{"event":"unsupported_claim"}]'))
          from public.agent_preset_copies c join public.notice_agent_launches l on l.source_run=c.source_run
          join public.agent_runs r on r.id=l.run_id where c.preset_id=v.id and r.actor_id=p_actor))
      from public.agent_presets v join public.agent_installations i on i.id=v.installation_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null
        and i.resource='contract-notice@1' order by v.revision desc limit 20),
    'firm',case when p_org is not null then jsonb_build_object(
      'listings',array(select to_jsonb(x) from (
        select distinct on (f.listing_id) f.id,f.listing_id,f.revision,f.name,f.summary,f.minimum_days,f.team,f.decided_at,u.email as author,
          coalesce(f.submitted_by=p_actor,false) as mine,
          (select jsonb_build_object('version',v.revision,'release',g.revision) from public.agent_presets v
            join public.agent_releases g on g.id=v.release_id join public.agent_installations i on i.id=v.installation_id
            where g.listing_id=f.listing_id and i.actor_id=p_actor and i.org_id=p_org and i.removed_at is null
              and v.retired_at is null order by v.revision desc limit 1) as adopted
        from public.agent_releases f left join auth.users u on u.id=f.submitted_by
        where f.org_id=p_org and f.state='approved' order by f.listing_id,f.revision desc) x order by x.name,x.id),
      'mine',array(select to_jsonb(x) from (
        select f.id,f.revision,f.name,f.state,f.reason,f.submitted_at,f.decided_at,v.revision as version
        from public.agent_releases f left join public.agent_presets v on v.id=f.source_preset
        where f.org_id=p_org and f.submitted_by=p_actor order by f.submitted_at desc limit 10) x),
      'reviews',case when can_manage then to_jsonb(array(select to_jsonb(x) from (
        select f.id,f.revision,f.name,f.summary,f.minimum_days,f.team,f.state,f.reason,f.submitted_at,f.decided_at,
          a.email as author,d.email as decided_by
        from public.agent_releases f left join auth.users a on a.id=f.submitted_by left join auth.users d on d.id=f.decided_by
        where f.org_id=p_org and f.state<>'cancelled'
        order by f.state='submitted' desc,f.state='approved' desc,f.submitted_at desc limit 50) x)) end) end,
    'evaluations',array(select to_jsonb(e) from (
      select v.id as preset_id,v.revision,l.example_set,l.results,l.elapsed_ms,l.at from public.agent_evaluations l
      join public.agent_presets v on v.id=l.preset_id join public.agent_installations i on i.id=v.installation_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null and l.example_set='notice-examples@1'
        and l.policy_revision=coalesce((select max(revision) from public.agent_policies where org_id=p_org),0)
      order by l.at desc,v.revision desc limit 20) e),
    'examples',public.notice_examples(),
    'version_events',array(select to_jsonb(e) from (
      select h.id,h.event,h.source_revision,h.reason,h.test,h.at,v.revision,u.email as actor
      from public.agent_version_events h join public.agent_presets v on v.id=h.preset_id
      join public.agent_installations i on i.id=h.installation_id left join auth.users u on u.id=h.actor_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null
        and i.resource='contract-notice@1' order by h.id desc limit 20) e),
    'copied_to',matter_id
  );
end;
$$;
revoke all on function public.agent_library(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agent_library(uuid,uuid,uuid,jsonb) to service_role;
