-- Migration date: 2026-12-23
-- Old presets have no workflow and retain the source review's team.
alter table public.agent_installations add column if not exists builder_draft jsonb;
alter table public.agent_presets add column if not exists workflow jsonb;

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
    'reviewer_instructions',case when current_scope and not expired and r.status='review' then
      (select v.workflow->>'instructions' from public.notice_agent_launches l
       join public.agent_preset_copies c on c.source_run=l.source_run
       join public.agent_presets v on v.id=c.preset_id where l.run_id=r.id) end,
    'review_until',r.review_until,'checkpoint',case when current_scope and not expired then r.checkpoint end,
    'finding',case when current_scope and not expired and r.status='review' then r.input->'finding' end,
    'report',case when current_scope and not expired and r.status='review' then r.prepared_report->>'body' end);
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
      from (select r.id as source_run,r.created_at,a.revision,a.task,a.minimum_days,a.state,v.workflow,v.revision as preset_revision,
          r.input->>'product_id' as product_id,r.input->>'version_id' as version_id
        from public.agent_runs r left join public.notice_agents a on a.source_run=r.id
        left join public.agent_preset_copies c on c.source_run=a.source_run
        left join public.agent_presets v on v.id=c.preset_id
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
  select v.workflow into procedure_config from public.agent_preset_copies c
    join public.agent_presets v on v.id=c.preset_id where c.source_run=source;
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
  excess integer;
  source_id uuid;
  matter_id uuid;
  email_address text;
  memo_allowed boolean := false;
  overview jsonb;
  contract constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
  memo constant jsonb := '{"workflow":"research-ai@1","agent":"research@2","policy":"ontario-local@1","provider":"ollama","model":"qwen2.5:3b","max_output_tokens":112}';
begin
  select email into strict email_address from auth.users where id=p_actor;
  if p_org is not null then
    perform 1 from public.org_members m join public.organizations o on o.id=m.org_id
      where m.org_id=p_org and m.user_id=p_actor and o.deleted_at is null and o.kind<>'personal'
      for share of m,o;
    if not found then raise no_data_found; end if;
    if p_memo is not null then memo_allowed := public.routing_editor(p_memo,p_org,p_actor); end if;
  end if;
  if resource_key='research-ai@1' and not memo_allowed then raise no_data_found; end if;

  if op='install' then
    insert into public.agent_installations as i(actor_id,org_id,resource) values(p_actor,p_org,resource_key)
    on conflict(actor_id,org_id,resource) do update
      set removed_at=null,installed_at=excluded.installed_at where i.removed_at is not null;
  elsif op='remove' then
    update public.agent_installations set removed_at=clock_timestamp()
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource=resource_key and removed_at is null;
  elsif op in ('draft','test','discard','save','restore','copy') then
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
      if op='test' then
        excess := greatest(0,(trial->>'amended')::integer - (trial->>'ceiling')::integer);
        outcome := jsonb_build_object('excess',excess,
          'delta',case when choices ? 'comparison' then (trial->>'amended')::integer - (trial->>'original')::integer end,
          'status',case
            when choices->>'critic'='completeness-critic@1' and (trial->>'missing_schedule')::boolean then 'missing_schedule'
            when excess<(candidate->>'minimum_days')::integer then 'below_minimum'
            else 'passed' end);
      end if;
      update public.agent_installations set builder_draft=candidate ||
        jsonb_build_object('id',gen_random_uuid(),'result',outcome) where id=installation.id;
    elsif op in ('save','discard') then
      if installation.builder_draft is null then raise exception 'missing_draft'; end if;
      if op='save' then
        candidate := installation.builder_draft;
        if candidate#>>'{result,status}' is distinct from 'passed' then raise exception 'test_required'; end if;
        insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow)
          values(installation.id,candidate->>'name',(candidate->>'minimum_days')::integer,active_revision+1,candidate->'workflow');
      end if;
      update public.agent_installations set builder_draft=null where id=installation.id;
    else
      select * into strict preset from public.agent_presets
        where id=(p_data->>'preset_id')::uuid and installation_id=installation.id;
      if op='restore' then
        insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow)
          values(installation.id,preset.name,preset.minimum_days,active_revision+1,preset.workflow);
      else
        if preset.revision<>active_revision then raise exception 'stale_preset'; end if;
        source_id := (p_data->>'source_run')::uuid;
        select project_id into strict matter_id from public.agent_runs where id=source_id
          and actor_id=p_actor and org_id is not distinct from p_org and definition=contract;
        -- This RPC rechecks edit rights, version, actor and completion. Revision zero
        -- refuses to overwrite an existing setup. The new draft needs a real test.
        perform public.private_notice_agents(matter_id,p_actor,jsonb_build_object(
          'action','save','source_run',source_id,'revision',0,'task',preset.name,'minimum_days',preset.minimum_days));
        insert into public.agent_preset_copies(source_run,preset_id) values(source_id,preset.id);
      end if;
    end if;
  elsif op<>'list' then raise exception 'invalid_action';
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
    'sources',array(select to_jsonb(v) from visible v where agent='contract' and status='completed'
      and not exists(select 1 from public.notice_agents n where n.source_run=v.id)
      and not exists(select 1 from public.notice_agent_launches l where l.run_id=v.id)
      order by created_at desc,id desc limit 25)
  ) into overview;
  return overview || jsonb_build_object(
    'memo_project',case when memo_allowed then p_memo end,
    'installed',array(select resource from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org and removed_at is null
        and (resource='contract-notice@1' or memo_allowed) order by resource),
    'draft',(select builder_draft from public.agent_installations i where i.actor_id=p_actor
      and i.org_id is not distinct from p_org and i.resource='contract-notice@1' and i.removed_at is null),
    'versions',array(select jsonb_build_object('id',v.id,'name',v.name,'minimum_days',v.minimum_days,'revision',v.revision,'workflow',v.workflow)
      from public.agent_presets v join public.agent_installations i on i.id=v.installation_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null
        and i.resource='contract-notice@1' order by v.revision desc limit 20),
    'copied_to',matter_id
  );
end;
$$;
revoke all on function public.agent_library(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agent_library(uuid,uuid,uuid,jsonb) to service_role;
