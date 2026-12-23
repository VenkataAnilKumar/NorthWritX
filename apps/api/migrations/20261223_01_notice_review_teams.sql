-- Migration date: 2026-12-23
-- Pin the drafting and critique assignments to each confirmed review. Legacy runs retain their original handoff.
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
            or team - array['drafting','critic','max_passes'] <> '{}'::jsonb then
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
      event_name := case when handoff is null then 'confirmed' else 'delegated' end;
    else
      select * into strict r from public.agent_runs where actor_id=p_actor and project_id=p_project
        and request_id=(p_data->>'request_id')::uuid and org_id is not distinct from project.org_id;
      if r.definition<>definition_v1 or r.original_digest<>fingerprint then raise exception 'request_conflict'; end if;
    end if;
  end if;

  current_scope := public.notice_run_evidence_current(r);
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
  return jsonb_build_object('id',r.id,'created_at',r.created_at,'status',r.status,
    'revision',r.revision,'events',r.events,'handoff',r.input->'handoff','report_id',r.report_id,'current_scope',current_scope,
    'expired',expired,
    'review_until',r.review_until,'checkpoint',case when current_scope and not expired then r.checkpoint end,
    'finding',case when current_scope and not expired and r.status='review' then r.input->'finding' end,
    'report',case when current_scope and not expired and r.status='review' then r.prepared_report->>'body' end);
end;
$$;
revoke all on function public.contract_notice_run(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.contract_notice_run(uuid,uuid,uuid,uuid,uuid,text,jsonb) to service_role;

-- Preserve the saved review’s team when reusing the same evidence through a private setup.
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
      from (select r.id as source_run,r.created_at,a.revision,a.task,a.minimum_days,a.state,
          r.input->>'product_id' as product_id,r.input->>'version_id' as version_id
        from public.agent_runs r left join public.notice_agents a on a.source_run=r.id
        where r.project_id=p_project and r.actor_id=p_actor and r.org_id is not distinct from matter.org_id
          and r.definition=contract and r.status='completed'
          and not exists(select 1 from public.notice_agent_launches l where l.run_id=r.id)
        order by (a.source_run is not null) desc,r.created_at desc limit 50) row_data);
  end if;

  select * into strict original from public.agent_runs r where r.id=source and r.actor_id=p_actor
    and r.project_id=p_project and r.org_id is not distinct from matter.org_id and r.definition=contract
    and r.status='completed' and not exists(select 1 from public.notice_agent_launches l where l.run_id=r.id)
    for update;
  select * into setup from public.notice_agents where source_run=source for update;
  if expected is distinct from coalesce(setup.revision,0) then raise exception 'stale_setup'; end if;
  if action='save' then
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
  if action='test' and setup.state<>'active' then
    update public.notice_agents set state=case when excess>=minimum_days then 'tested' else 'failed' end,
      updated_at=clock_timestamp() where source_run=source returning * into setup;
    return to_jsonb(setup)||jsonb_build_object('sample',finding);
  end if;
  if excess<setup.minimum_days then raise exception 'condition_failed'; end if;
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
        || case when original.input#>>'{handoff,critic}' is null then '{}'::jsonb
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
