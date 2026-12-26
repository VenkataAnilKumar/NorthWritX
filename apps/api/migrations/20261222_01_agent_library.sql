-- Migration date: 2026-12-22
-- A personal installation is unique within its origin workspace. No document,
-- role, provider secret or execution permission travels with a definition.
create table if not exists public.agent_installations (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  resource text not null check (resource in ('contract-notice@1','research-ai@1')),
  installed_at timestamptz not null default clock_timestamp(),
  removed_at timestamptz,
  unique nulls not distinct (actor_id,org_id,resource)
);
create table if not exists public.agent_presets (
  id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.agent_installations(id) on delete cascade,
  name text not null check (length(name) between 3 and 80),
  minimum_days integer not null check (minimum_days between 0 and 999),
  revision integer not null check (revision>0),
  created_at timestamptz not null default clock_timestamp(),
  unique (installation_id,revision)
);
create table if not exists public.agent_preset_copies (
  source_run uuid primary key references public.notice_agents(source_run) on delete cascade,
  preset_id uuid not null references public.agent_presets(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.agent_installations enable row level security;
alter table public.agent_presets enable row level security;
alter table public.agent_preset_copies enable row level security;
revoke all on public.agent_installations,public.agent_presets,public.agent_preset_copies
  from public,anon,authenticated,service_role;

create or replace function public.agent_library(p_actor uuid,p_org uuid,p_memo uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := p_data->>'action';
  resource_key text := p_data->>'resource';
  installation public.agent_installations%rowtype;
  preset public.agent_presets%rowtype;
  active_revision integer;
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
  elsif op in ('save','restore','copy') then
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource='contract-notice@1' and removed_at is null for update;
    select coalesce(max(revision),0) into active_revision from public.agent_presets
      where installation_id=installation.id;
    if active_revision is distinct from (p_data->>'revision')::integer then raise exception 'stale_preset'; end if;
    if op='save' then
      insert into public.agent_presets(installation_id,name,minimum_days,revision)
        values(installation.id,p_data->>'name',(p_data->>'minimum_days')::integer,active_revision+1);
    else
      select * into strict preset from public.agent_presets
        where id=(p_data->>'preset_id')::uuid and installation_id=installation.id;
      if op='restore' then
        insert into public.agent_presets(installation_id,name,minimum_days,revision)
          values(installation.id,preset.name,preset.minimum_days,active_revision+1);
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
    'versions',array(select jsonb_build_object('id',v.id,'name',v.name,'minimum_days',v.minimum_days,'revision',v.revision)
      from public.agent_presets v join public.agent_installations i on i.id=v.installation_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null
        and i.resource='contract-notice@1' order by v.revision desc limit 20),
    'copied_to',matter_id
  );
end;
$$;
revoke all on function public.agent_library(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agent_library(uuid,uuid,uuid,jsonb) to service_role;
