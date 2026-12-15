-- Migration date: 2026-12-15
create table if not exists public.work_product_source_replacements (
  version_id uuid not null references public.work_product_versions(id) on delete cascade,
  previous_index integer not null check (previous_index between 0 and 49),
  replacement_index integer not null check (replacement_index between 0 and 49),
  rationale text not null check (char_length(rationale) between 1 and 1000),
  recorded_by uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  primary key (version_id, previous_index)
);
alter table public.work_product_source_replacements enable row level security;
revoke all on public.work_product_source_replacements from public, anon, authenticated, service_role;

create or replace function public.review_work_product_sources(
  p_project_id uuid, p_product_id uuid, p_version_id uuid,
  p_actor_id uuid, p_actor_email text, p_replacement jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  matter public.projects%rowtype;
  product public.work_products%rowtype;
  successor public.work_product_versions%rowtype;
  predecessor public.work_product_versions%rowtype;
  actor_role text;
  previous_sources jsonb;
  replacement_sources jsonb;
  v_previous_index integer := (p_replacement->>'previous_index')::integer;
  v_replacement_index integer := (p_replacement->>'replacement_index')::integer;
  prior_source jsonb;
  new_source jsonb;
  recorded public.work_product_source_replacements%rowtype;
  links jsonb;
begin
  select * into matter from public.projects where id=p_project_id for share;
  if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  select * into product from public.work_products where id=p_product_id and project_id=p_project_id for share;
  if not found then raise exception 'work_product_missing' using errcode='P0002'; end if;
  if p_replacement is not null then
    if matter.org_id is null then
      perform 1 from public.project_access_grants
        where project_id=p_project_id and email=lower(p_actor_email) for share nowait;
    else
      perform 1 from public.organizations where id=matter.org_id for share nowait;
      perform 1 from public.org_members where org_id=matter.org_id and user_id=p_actor_id for share nowait;
      perform 1 from public.project_org_access_overrides
        where project_id=p_project_id and user_id=p_actor_id for share nowait;
    end if;
  end if;
  actor_role := public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor_id::text,p_actor_email);
  if actor_role is null then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  if p_replacement is not null and actor_role not in ('owner','editor') then
    raise exception 'work_product_edit_denied' using errcode='42501';
  end if;
  select * into successor from public.work_product_versions where work_product_id=p_product_id and id=p_version_id;
  if not found then raise exception 'work_product_version_missing' using errcode='P0002'; end if;
  select * into predecessor from public.work_product_versions
    where work_product_id=p_product_id and id=successor.based_on_version_id;
  if not found then raise exception 'work_product_predecessor_missing' using errcode='P0002'; end if;

  previous_sources := public.resolve_work_product_sources(p_project_id,p_actor_id,p_actor_email,predecessor.sources);
  replacement_sources := public.resolve_work_product_sources(p_project_id,p_actor_id,p_actor_email,successor.sources);
  if p_replacement is not null then
    prior_source := previous_sources->v_previous_index;
    new_source := replacement_sources->v_replacement_index;
    if v_previous_index not between 0 and 49 or v_replacement_index not between 0 and 49
      or prior_source is null or new_source is null then
      raise exception 'work_product_source_changed' using errcode='P0001';
    end if;
    -- Compare immutable source identity. Changing a locator alone is an edit,
    -- not evidence that a replacement document supersedes the earlier source.
    if replacement_sources @> jsonb_build_array(prior_source - 'locator')
       or previous_sources @> jsonb_build_array(new_source - 'locator') then
      raise exception 'work_product_source_changed' using errcode='P0001';
    end if;
    select * into recorded from public.work_product_source_replacements r
      where r.version_id=p_version_id and r.previous_index=v_previous_index;
    if not found then
      -- Serialize competing approvals of the same predecessor reference.
      perform 1 from public.work_products where id=p_product_id for update nowait;
      if product.current_version_id is distinct from p_version_id then
        raise exception 'work_product_version_changed' using errcode='P0001';
      end if;
      insert into public.work_product_source_replacements(version_id,previous_index,replacement_index,rationale,recorded_by)
        values (p_version_id,v_previous_index,v_replacement_index,p_replacement->>'rationale',p_actor_id)
        on conflict do nothing;
      select * into recorded from public.work_product_source_replacements r
        where r.version_id=p_version_id and r.previous_index=v_previous_index;
    end if;
    if recorded.replacement_index is distinct from v_replacement_index
       or recorded.recorded_by is distinct from p_actor_id
       or recorded.rationale is distinct from p_replacement->>'rationale' then
      raise exception 'work_product_source_replacement_conflict' using errcode='P0001';
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'previous_index',r.previous_index,'replacement_index',r.replacement_index,
    'rationale',r.rationale,'recorded_at',r.recorded_at
  ) order by r.previous_index),'[]'::jsonb) into links
  from public.work_product_source_replacements r where r.version_id=p_version_id;
  return jsonb_build_object(
    'previous_revision',predecessor.revision,'previous_sources',previous_sources,
    'replacement_sources',replacement_sources,'replacements',links,
    'can_record',product.current_version_id=p_version_id and actor_role in ('owner','editor')
  );
end;
$$;
revoke all on function public.review_work_product_sources(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.review_work_product_sources(uuid,uuid,uuid,uuid,text,jsonb) to service_role;
