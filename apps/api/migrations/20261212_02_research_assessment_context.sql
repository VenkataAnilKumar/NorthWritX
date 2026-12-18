-- Migration date: 2026-12-12
alter table public.research_assessments add column if not exists claim_context text;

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
  select * into memo from public.research_memos where id = p_memo_id and project_id = p_project_id for share;
  if not found or (memo.passage->>'source_type') is distinct from 'ontario_statute' then
    raise exception 'research_memo_missing' using errcode = 'P0002';
  end if;
  -- Keep the role's underlying rows stable through the insert. Grant and
  -- override inserts already take an exclusive lock on the project row.
  -- NOWAIT avoids a deadlock with an access update that already holds a row.
  if project.org_id is null then
    perform 1 from public.project_access_grants
      where project_id = p_project_id and email = lower(p_actor_email) for share nowait;
  else
    perform 1 from public.organizations where id = project.org_id for share nowait;
    perform 1 from public.org_members
      where org_id = project.org_id and user_id = p_actor_id for share nowait;
    perform 1 from public.project_org_access_overrides
      where project_id = p_project_id and user_id = p_actor_id for share nowait;
  end if;
  actor_role := public.project_access_role(project.id, project.user_id, project.org_id, p_actor_id::text, p_actor_email);
  if actor_role is null then raise exception 'research_matter_denied' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'editor') then raise exception 'research_edit_denied' using errcode = '42501'; end if;

  if coalesce(p_review->>'claim_context', '') = ''
    or strpos(memo.finding, p_review->>'claim_context') = 0
    or strpos(p_review->>'claim_context', p_review->>'claim') = 0 then
    raise exception 'research_claim_changed' using errcode = 'P0001';
  end if;

  insert into public.research_assessments(id, memo_id, reviewer_id, claim, claim_context, rationale, state, evidence)
  values ((p_review->>'id')::uuid, p_memo_id, p_actor_id, p_review->>'claim', p_review->>'claim_context',
    p_review->>'rationale', p_review->>'state', p_review->'evidence')
  on conflict (id) do nothing returning * into assessment;
  if found then return assessment; end if;

  select * into assessment from public.research_assessments
    where id = (p_review->>'id')::uuid and memo_id = p_memo_id;
  if not found then raise exception 'research_assessment_missing' using errcode = 'P0002'; end if;
  if assessment.reviewer_id is distinct from p_actor_id or assessment.claim is distinct from p_review->>'claim'
    or (assessment.claim_context is not null and assessment.claim_context is distinct from p_review->>'claim_context')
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
