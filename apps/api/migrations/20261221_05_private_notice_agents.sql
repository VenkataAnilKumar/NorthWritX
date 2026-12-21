-- Migration date: 2026-12-21
-- A private setup references an existing run. Never duplicate the report,
-- document text, credentials or editor grants in the configuration.
create table if not exists public.notice_agents (
  source_run uuid primary key references public.agent_runs(id) on delete cascade,
  revision integer not null check (revision > 0),
  task text not null check (length(task) between 3 and 140),
  minimum_days integer not null check (minimum_days between 0 and 999),
  state text not null check (state in ('draft','tested','active','failed')),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.notice_agents enable row level security;
revoke all on public.notice_agents from public,anon,authenticated,service_role;

-- Retain the identity of the exact setup revision used for each private report.
create table if not exists public.notice_agent_launches (
  run_id uuid primary key references public.agent_runs(id) on delete cascade,
  source_run uuid not null references public.notice_agents(source_run) on delete cascade,
  revision integer not null,
  minimum_days integer not null,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.notice_agent_launches enable row level security;
revoke all on public.notice_agent_launches from public,anon,authenticated,service_role;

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
        'request_id',p_data->>'request_id','goal','check_notice_ceiling','finding',finding,'snapshot',original.input->'snapshot'));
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
