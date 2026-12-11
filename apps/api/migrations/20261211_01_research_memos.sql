create table if not exists public.research_memos (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  question text not null check (char_length(question) between 1 and 1000),
  finding text not null check (char_length(finding) between 1 and 20000),
  as_of date not null,
  passage jsonb not null check (jsonb_typeof(passage) = 'object')
);
create index if not exists research_memos_project_created on public.research_memos(project_id, created_at desc, id);
alter table public.research_memos enable row level security;
revoke all on public.research_memos from public, anon, authenticated, service_role;
grant select on public.research_memos to service_role;

create or replace function public.save_research_memo(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_memo jsonb
) returns public.research_memos
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  project public.projects%rowtype;
  memo public.research_memos%rowtype;
  actor_role text;
begin
  select * into project from public.projects where id = p_project_id for share;
  if not found then raise exception 'research_matter_missing' using errcode = 'P0002'; end if;
  actor_role := public.project_access_role(project.id, project.user_id, project.org_id, p_actor_id::text, p_actor_email);
  if actor_role is null then raise exception 'research_matter_denied' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'editor') then raise exception 'research_edit_denied' using errcode = '42501'; end if;

  insert into public.research_memos(id, project_id, created_by, question, finding, as_of, passage)
  values ((p_memo->>'id')::uuid, p_project_id, p_actor_id, p_memo->>'question',
    p_memo->>'finding', (p_memo->>'as_of')::date, p_memo->'passage')
  on conflict (id) do nothing returning * into memo;
  if found then return memo; end if;

  select * into memo from public.research_memos where id = (p_memo->>'id')::uuid and project_id = p_project_id;
  if not found then raise exception 'research_memo_missing' using errcode = 'P0002'; end if;
  if memo.created_by is distinct from p_actor_id or memo.question is distinct from p_memo->>'question'
    or memo.finding is distinct from p_memo->>'finding' or memo.as_of is distinct from (p_memo->>'as_of')::date
    or memo.passage is distinct from p_memo->'passage' then
    raise exception 'research_memo_request_conflict' using errcode = 'P0001';
  end if;
  return memo;
end;
$$;
revoke all on function public.save_research_memo(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_research_memo(uuid,uuid,text,jsonb) to service_role;
