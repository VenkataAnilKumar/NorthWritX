-- Migration date: 2026-12-12
create table if not exists public.research_assessments (
  id uuid primary key,
  memo_id uuid not null references public.research_memos(id) on delete cascade,
  reviewer_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  claim text not null check (char_length(claim) between 1 and 2000),
  rationale text not null check (char_length(rationale) between 1 and 4000),
  state text not null check (state in ('verified', 'unverified', 'contradicted')),
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 5),
  check (state = 'unverified' or jsonb_array_length(evidence) > 0)
);
create index if not exists research_assessments_memo_order
  on public.research_assessments(memo_id, created_at desc, id);
alter table public.research_assessments enable row level security;
revoke all on public.research_assessments from public, anon, authenticated, service_role;
grant select on public.research_assessments to service_role;

create or replace function public.save_research_assessment(
  p_project_id uuid, p_memo_id uuid, p_actor_id uuid, p_actor_email text, p_review jsonb
) returns public.research_assessments
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  memo public.research_memos%rowtype;
  project public.projects%rowtype;
  assessment public.research_assessments%rowtype;
  actor_role text;
begin
  select * into project from public.projects where id = p_project_id for share;
  if not found then raise exception 'research_matter_missing' using errcode = 'P0002'; end if;
  actor_role := public.project_access_role(project.id, project.user_id, project.org_id, p_actor_id::text, p_actor_email);
  if actor_role is null then raise exception 'research_matter_denied' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'editor') then raise exception 'research_edit_denied' using errcode = '42501'; end if;

  select * into memo from public.research_memos where id = p_memo_id and project_id = p_project_id for share;
  if not found or (memo.passage->>'source_type') is distinct from 'ontario_statute' then
    raise exception 'research_memo_missing' using errcode = 'P0002';
  end if;
  if strpos(memo.finding, p_review->>'claim') = 0 then
    raise exception 'research_claim_changed' using errcode = 'P0001';
  end if;

  insert into public.research_assessments(id, memo_id, reviewer_id, claim, rationale, state, evidence)
  values ((p_review->>'id')::uuid, p_memo_id, p_actor_id, p_review->>'claim',
    p_review->>'rationale', p_review->>'state', p_review->'evidence')
  on conflict (id) do nothing returning * into assessment;
  if found then return assessment; end if;

  select * into assessment from public.research_assessments
    where id = (p_review->>'id')::uuid and memo_id = p_memo_id;
  if not found then raise exception 'research_assessment_missing' using errcode = 'P0002'; end if;
  if assessment.reviewer_id is distinct from p_actor_id or assessment.claim is distinct from p_review->>'claim'
    or assessment.rationale is distinct from p_review->>'rationale'
    or assessment.state is distinct from p_review->>'state'
    or assessment.evidence is distinct from p_review->'evidence' then
    raise exception 'research_assessment_request_conflict' using errcode = 'P0001';
  end if;
  return assessment;
end;
$$;
revoke all on function public.save_research_assessment(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_research_assessment(uuid,uuid,uuid,text,jsonb) to service_role;
