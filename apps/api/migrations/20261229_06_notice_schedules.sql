-- Migration date: 2026-12-29
-- A schedule starts an enabled Matter setup for its owner, through the same function as a manual start.
-- It holds a local time and a named zone, so the review keeps its clock time across daylight-saving changes.
create table if not exists public.notice_schedules (
  id uuid primary key default gen_random_uuid(),
  source_run uuid not null unique references public.notice_agents(source_run) on delete cascade,
  setup_revision integer not null,
  revision integer not null default 1,
  frequency text not null check (frequency in ('daily','weekdays','weekly','monthly')),
  local_time time not null,
  day integer,
  time_zone text not null,
  next_at timestamptz,
  -- Null while active. 'owner' when paused by hand, otherwise why the server stopped it.
  paused text,
  created_at timestamptz not null default clock_timestamp(),
  constraint notice_schedules_day_check check (case frequency when 'weekly' then day is not null and day between 1 and 7
    when 'monthly' then day is not null and day between 1 and 28 else day is null end),
  constraint notice_schedules_paused_check check ((paused is null)=(next_at is not null))
);
create index if not exists notice_schedules_due on public.notice_schedules(next_at) where next_at is not null;
alter table public.notice_schedules enable row level security;
revoke all on public.notice_schedules from public,anon,authenticated,service_role;

create table if not exists public.notice_schedule_events (
  id bigint generated always as identity primary key,
  schedule_id uuid not null references public.notice_schedules(id) on delete cascade,
  event text not null check (event in ('saved','paused','resumed','started','waiting','missed','failed','stopped')),
  -- The planned time. One outcome for each, whichever worker gets there.
  due_at timestamptz,
  reason text,
  run_id uuid references public.agent_runs(id) on delete set null,
  at timestamptz not null default clock_timestamp(),
  unique (schedule_id,due_at)
);
create index if not exists notice_schedule_events_run on public.notice_schedule_events(run_id) where run_id is not null;
alter table public.notice_schedule_events enable row level security;
revoke all on public.notice_schedule_events from public,anon,authenticated,service_role;

-- One candidate for each local date. A time the clocks skip moves forward by the gap, and a repeated
-- time counts once.
create or replace function public.next_notice_schedule(p_frequency text,p_time time,p_day integer,p_zone text,p_after timestamptz)
returns timestamptz language sql stable security invoker set search_path='' as $$
  select min(at) from (
    select (day+p_time) at time zone p_zone as at
    from (select (p_after at time zone p_zone)::date+n as day from generate_series(0,32) n) days
    where case p_frequency when 'daily' then true when 'weekdays' then extract(isodow from day)<6
      when 'weekly' then extract(isodow from day)=p_day when 'monthly' then extract(day from day)=p_day end
  ) candidates where at>p_after;
$$;
revoke all on function public.next_notice_schedule(text,time,integer,text,timestamptz) from public,anon,authenticated,service_role;

-- Handles one due schedule and reports whether there was one. Workers call it until it returns false.
create or replace function public.dispatch_notice_schedule()
returns boolean language plpgsql security definer set search_path='' as $$
declare
  s public.notice_schedules%rowtype;
  actor uuid;
  matter uuid;
  started uuid;
  outcome text := 'started';
  why text;
begin
  select * into s from public.notice_schedules where next_at<=clock_timestamp()
    order by next_at for update skip locked limit 1;
  if not found then return false; end if;
  select r.actor_id,r.project_id into strict actor,matter from public.agent_runs r where r.id=s.source_run;
  if s.next_at<clock_timestamp()-interval '1 hour' then
    -- Do not surprise anyone with late work after an outage. The next planned time still runs.
    outcome := 'missed';
  elsif exists(select 1 from public.notice_schedule_events e join public.agent_runs r on r.id=e.run_id
    where e.schedule_id=s.id and (r.status in ('queued','running') or (r.status='review' and r.review_until>clock_timestamp()))) then
    outcome := 'waiting';
  else
    begin
      started := (public.private_notice_agents(matter,actor,jsonb_build_object('action','run','source_run',s.source_run,
        'revision',s.setup_revision,'request_id',gen_random_uuid()))->>'run_id')::uuid;
    exception when others then
      -- Leave a busy or failing database to the next poll.
      if left(sqlstate,2) in ('08','40','53','55','57','58','XX') then raise; end if;
      outcome := 'stopped';
      why := case when sqlstate='P0002' then 'access'
        when sqlstate='NW403' then 'agent_withdrawn'
        when sqlstate='NW423' then 'version_unavailable'
        when sqlerrm in ('evidence_changed','scope_changed') then 'evidence_changed'
        when sqlerrm in ('stale_setup','invalid_transition','condition_failed') then 'setup_changed' end;
      -- Keep the schedule after a fault that is not about its setup, access or evidence.
      if why is null then outcome := 'failed'; end if;
    end;
  end if;
  insert into public.notice_schedule_events(schedule_id,event,due_at,reason,run_id) values(s.id,outcome,s.next_at,why,started);
  update public.notice_schedules set revision=case when why is null then revision else revision+1 end,paused=why,
    next_at=case when why is null then public.next_notice_schedule(frequency,local_time,day,time_zone,clock_timestamp()) end where id=s.id;
  return true;
end;
$$;
revoke all on function public.dispatch_notice_schedule() from public,anon,authenticated,service_role;
grant execute on function public.dispatch_notice_schedule() to service_role;

create or replace function public.notice_schedules(p_actor uuid,p_org uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := p_data->>'action';
  s public.notice_schedules%rowtype;
  source public.agent_runs%rowtype;
  setup public.notice_agents%rowtype;
  matter public.projects%rowtype;
  email_address text;
begin
  select email into strict email_address from auth.users where id=p_actor;
  if p_org is not null then
    perform 1 from public.org_members m join public.organizations o on o.id=m.org_id
      where m.org_id=p_org and m.user_id=p_actor and o.deleted_at is null and o.kind<>'personal' for share of m,o;
    if not found then raise no_data_found; end if;
  end if;
  if op in ('save','pause','resume','delete') then
    -- Take the schedule first, in the same order as the dispatcher.
    select * into s from public.notice_schedules where source_run=(p_data->>'source_run')::uuid for update;
    select * into strict source from public.agent_runs
      where id=(p_data->>'source_run')::uuid and actor_id=p_actor and org_id is not distinct from p_org;
    if coalesce(s.revision,0) is distinct from (p_data->>'revision')::integer then raise exception 'stale_schedule'; end if;
    if op='delete' then
      delete from public.notice_schedules where id=s.id;
    elsif op='pause' then
      if s.paused is not null then raise exception 'stale_schedule'; end if;
      update public.notice_schedules set paused='owner',next_at=null,revision=revision+1 where id=s.id;
      insert into public.notice_schedule_events(schedule_id,event) values(s.id,'paused');
    else
      -- Scheduling needs what a manual start needs. The dispatcher checks it again each time.
      select * into strict matter from public.projects where id=source.project_id for share;
      if coalesce(public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor::text,email_address),'') not in ('owner','editor')
        then raise no_data_found; end if;
      select * into setup from public.notice_agents where source_run=source.id for share;
      if setup.state is distinct from 'active' then raise exception 'setup_inactive'; end if;
      perform public.require_agents(p_org,public.notice_requirements(coalesce((select v.workflow->'team' from public.agent_preset_copies c
        join public.agent_presets v on v.id=c.preset_id where c.source_run=source.id),source.input->'handoff')));
      if exists(select 1 from public.agent_preset_copies c join public.agent_presets v on v.id=c.preset_id
        left join public.agent_releases f on f.id=v.release_id
        where c.source_run=source.id and (v.suspended_at is not null or v.retired_at is not null or f.state='withdrawn')) then
        raise exception 'version_unavailable' using errcode='NW423';
      end if;
      if not public.notice_run_evidence_current(source) then raise exception 'evidence_changed'; end if;
      if op='resume' then
        if s.paused is null then raise exception 'stale_schedule'; end if;
      else
        if not exists(select 1 from pg_catalog.pg_timezone_names where name=p_data->>'time_zone') then
          raise exception 'invalid_time_zone' using errcode='22023'; end if;
        if s.id is null and (select count(*) from public.notice_schedules n join public.agent_runs r on r.id=n.source_run
          where r.actor_id=p_actor)>=20 then raise exception 'schedule_limit'; end if;
        s.frequency := p_data->>'frequency';
        s.local_time := (p_data->>'time')::time;
        s.day := (p_data->>'day')::integer;
        s.time_zone := p_data->>'time_zone';
      end if;
      insert into public.notice_schedules as n(source_run,setup_revision,frequency,local_time,day,time_zone,next_at)
        values(source.id,setup.revision,s.frequency,s.local_time,s.day,s.time_zone,
          public.next_notice_schedule(s.frequency,s.local_time,s.day,s.time_zone,clock_timestamp()))
        on conflict(source_run) do update set setup_revision=excluded.setup_revision,frequency=excluded.frequency,
          local_time=excluded.local_time,day=excluded.day,time_zone=excluded.time_zone,next_at=excluded.next_at,
          paused=null,revision=n.revision+1
        returning * into s;
      insert into public.notice_schedule_events(schedule_id,event) values(s.id,case op when 'resume' then 'resumed' else 'saved' end);
    end if;
  end if;
  return jsonb_build_object(
    'schedules',array(select to_jsonb(x) from (
      select n.source_run,n.revision,n.frequency,to_char(n.local_time,'HH24:MI') as time,n.day,n.time_zone,n.next_at,n.paused,
        -- A Matter this person can no longer open keeps its name private.
        case when a.allowed then p.name end as matter,case when a.allowed then p.id end as project_id,case when a.allowed then g.task end as task,
        array(select to_jsonb(y) from (
          select e.id,e.event,e.due_at,e.reason,e.at,case when a.allowed and l.id is not null then jsonb_build_object('id',l.id,
            'product_id',l.input->>'product_id','version_id',l.input->>'version_id','status',l.status) end as run
          from public.notice_schedule_events e left join public.agent_runs l on l.id=e.run_id
          where e.schedule_id=n.id order by e.id desc limit 5) y) as events
      from public.notice_schedules n join public.notice_agents g on g.source_run=n.source_run
      join public.agent_runs r on r.id=n.source_run join public.projects p on p.id=r.project_id
      cross join lateral (select coalesce(public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,email_address),'')
        in ('owner','editor') as allowed) a
      where r.actor_id=p_actor and r.org_id is not distinct from p_org
      order by n.paused is null or n.paused='owner',n.next_at nulls last,n.created_at) x),
    'setups',array(select to_jsonb(x) from (
      select g.source_run,g.task,p.name as matter from public.notice_agents g
      join public.agent_runs r on r.id=g.source_run join public.projects p on p.id=r.project_id
      where r.actor_id=p_actor and r.org_id is not distinct from p_org and g.state='active'
        and not exists(select 1 from public.notice_schedules n where n.source_run=g.source_run)
        and public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,email_address) in ('owner','editor')
      order by g.updated_at desc limit 50) x));
end;
$$;
revoke all on function public.notice_schedules(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.notice_schedules(uuid,uuid,jsonb) to service_role;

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
    'schedules_stopped',(select count(*) from public.notice_schedules n join public.agent_runs r on r.id=n.source_run
      where r.actor_id=p_actor and r.org_id is not distinct from p_org and n.paused<>'owner'),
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
