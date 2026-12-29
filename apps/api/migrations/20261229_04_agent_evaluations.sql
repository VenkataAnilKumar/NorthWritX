-- Migration date: 2026-12-29
-- One rule for the Builder's sample test and for comparing versions.
create or replace function public.notice_sample_result(p_minimum integer,p_team jsonb,p_sample jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('excess',excess,
    'delta',case when p_team ? 'comparison' then (p_sample->>'amended')::integer - (p_sample->>'original')::integer end,
    'status',case
      when p_team->>'critic'='completeness-critic@1' and (p_sample->>'missing_schedule')::boolean then 'missing_schedule'
      when excess<p_minimum then 'below_minimum'
      else 'passed' end)
  from (select greatest(0,(p_sample->>'amended')::integer - (p_sample->>'ceiling')::integer) as excess) x;
$$;
revoke all on function public.notice_sample_result(integer,jsonb,jsonb) from public,anon,authenticated,service_role;

-- The same synthetic examples for every version. Change them only under a new set name.
create or replace function public.notice_examples()
returns jsonb language sql immutable set search_path='' as $$
  select '[{"id":"above","original":30,"amended":47,"ceiling":45,"missing_schedule":false},
    {"id":"one_above","original":30,"amended":46,"ceiling":45,"missing_schedule":false},
    {"id":"at_limit","original":30,"amended":45,"ceiling":45,"missing_schedule":false},
    {"id":"within","original":30,"amended":40,"ceiling":45,"missing_schedule":false},
    {"id":"shorter","original":90,"amended":60,"ceiling":45,"missing_schedule":false},
    {"id":"no_schedule","original":30,"amended":47,"ceiling":45,"missing_schedule":true}]'::jsonb;
$$;
revoke all on function public.notice_examples() from public,anon,authenticated,service_role;

-- A version never changes, so one row per version, example set and firm policy is enough.
create table if not exists public.agent_evaluations (
  preset_id uuid not null references public.agent_presets(id) on delete cascade,
  example_set text not null,
  policy_revision integer not null,
  results jsonb not null,
  elapsed_ms numeric(10,3) not null,
  at timestamptz not null default clock_timestamp(),
  primary key (preset_id,example_set,policy_revision)
);
alter table public.agent_evaluations enable row level security;
revoke all on public.agent_evaluations from public,anon,authenticated,service_role;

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
  next_policy text[];
  version_event text;
  source_revision integer;
  can_manage boolean := false;
  contract constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
  memo constant jsonb := '{"workflow":"research-ai@1","agent":"research@2","policy":"ontario-local@1","provider":"ollama","model":"qwen2.5:3b","max_output_tokens":112}';
begin
  select email into strict email_address from auth.users where id=p_actor;
  if op='policy' then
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
  elsif op in ('draft','test','discard','save','restore','clone','copy') then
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
    else
      select * into strict preset from public.agent_presets
        where id=(p_data->>'preset_id')::uuid and installation_id=installation.id;
      -- Resume a suspended version instead, so its history shows who lifted the stop.
      if op in ('restore','copy') and preset.suspended_at is not null
        or op='copy' and preset.retired_at is not null then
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
        insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow)
          values(installation.id,preset.name,preset.minimum_days,active_revision+1,preset.workflow)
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
        'created_at',v.created_at,'state',case when v.retired_at is not null then 'retired'
          when v.suspended_at is not null then 'suspended' else 'released' end,
        'runs',(select jsonb_build_object('started',count(*),
            'prepared',count(*) filter (where r.events @> '[{"event":"prepared"}]'),
            'rejected',count(*) filter (where r.events @> '[{"event":"missing_schedule"}]' or r.events @> '[{"event":"unsupported_claim"}]'))
          from public.agent_preset_copies c join public.notice_agent_launches l on l.source_run=c.source_run
          join public.agent_runs r on r.id=l.run_id where c.preset_id=v.id and r.actor_id=p_actor))
      from public.agent_presets v join public.agent_installations i on i.id=v.installation_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null
        and i.resource='contract-notice@1' order by v.revision desc limit 20),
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
