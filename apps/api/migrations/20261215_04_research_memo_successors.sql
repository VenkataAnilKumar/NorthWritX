-- Migration date: 2026-12-15
alter table public.research_memos add column if not exists based_on_memo_id uuid
  references public.research_memos(id) on delete set null;

create or replace function public.save_research_memo(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_memo jsonb
) returns public.research_memos
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  project public.projects%rowtype;
  memo public.research_memos%rowtype;
  actor_role text;
  predecessor public.research_memos%rowtype;
  predecessor_id uuid := (p_memo->>'based_on_memo_id')::uuid;
begin
  select * into project from public.projects where id = p_project_id for share;
  if not found then raise exception 'research_matter_missing' using errcode = 'P0002'; end if;
  actor_role := public.project_access_role(project.id, project.user_id, project.org_id, p_actor_id::text, p_actor_email);
  if actor_role is null then raise exception 'research_matter_denied' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'editor') then raise exception 'research_edit_denied' using errcode = '42501'; end if;

  if predecessor_id is not null then
    select * into predecessor from public.research_memos
      where id = predecessor_id and project_id = p_project_id for share;
    if not found then raise exception 'research_memo_missing' using errcode = 'P0002'; end if;
    if predecessor.as_of = (p_memo->>'as_of')::date
      or (predecessor.passage->>'source_id') is distinct from (p_memo->'passage'->>'source_id') then
      raise exception 'research_successor_scope_invalid' using errcode = 'P0001';
    end if;
  end if;

  insert into public.research_memos(id, project_id, created_by, question, finding, as_of, passage, based_on_memo_id)
  values ((p_memo->>'id')::uuid, p_project_id, p_actor_id, p_memo->>'question',
    p_memo->>'finding', (p_memo->>'as_of')::date, p_memo->'passage', predecessor_id)
  on conflict (id) do nothing returning * into memo;
  if found then return memo; end if;

  select * into memo from public.research_memos where id = (p_memo->>'id')::uuid and project_id = p_project_id;
  if not found then raise exception 'research_memo_missing' using errcode = 'P0002'; end if;
  if memo.created_by is distinct from p_actor_id or memo.question is distinct from p_memo->>'question'
    or memo.finding is distinct from p_memo->>'finding' or memo.as_of is distinct from (p_memo->>'as_of')::date
    or memo.passage is distinct from p_memo->'passage'
    or memo.based_on_memo_id is distinct from predecessor_id then
    raise exception 'research_memo_request_conflict' using errcode = 'P0001';
  end if;
  return memo;
end;
$$;
revoke all on function public.save_research_memo(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_research_memo(uuid,uuid,text,jsonb) to service_role;
