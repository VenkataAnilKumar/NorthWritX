-- Migration date: 2026-12-15
create table if not exists public.work_product_claim_assessments (
  id uuid primary key,
  version_id uuid not null references public.work_product_versions(id) on delete cascade,
  reviewer_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  claim text not null check (char_length(claim) between 1 and 2000),
  claim_context text not null,
  rationale text not null check (char_length(rationale) between 1 and 4000),
  state text not null check (state in ('verified','unverified','contradicted')),
  source_index integer check (source_index between 0 and 49),
  text_revision uuid,
  excerpt text check (char_length(excerpt) between 1 and 4000),
  check ((source_index is not null and text_revision is not null and excerpt is not null)
      or (state='unverified' and source_index is null and text_revision is null and excerpt is null))
);
create index if not exists work_product_claim_assessments_history
  on public.work_product_claim_assessments(version_id,created_at desc,id);
alter table public.work_product_claim_assessments enable row level security;
revoke all on public.work_product_claim_assessments from public,anon,authenticated,service_role;

-- Resolve a passage solely within the authorized, immutable draft source. Keep
-- the matched document, version and text generation locked through the write.
create or replace function public.work_product_claim_passage(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_ref jsonb, p_excerpt text
) returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  resolved uuid;
begin
  select t.source_revision into resolved
  from public.documents d join public.document_versions v on v.document_id=d.id
    join public.document_version_texts t on t.version_id=v.id and t.source_revision=v.text_revision
  where d.id=(p_ref->>'document_id')::uuid and d.project_id=p_project_id and d.archived_at is null
    and v.id=(p_ref->>'version_id')::uuid and v.deleted_at is null and v.storage_path is not null
    and v.content_sha256=p_ref->>'content_sha256' and t.source_sha256=v.content_sha256
    and t.status='ready' and t.extractor_version=1 and strpos(t.text_content,p_excerpt)>0
    and public.document_text_access(d.id,p_actor_id::text,p_actor_email)
  for share of d,v,t;
  return resolved;
end;
$$;
revoke all on function public.work_product_claim_passage(uuid,uuid,text,jsonb,text) from public,anon,authenticated;

create or replace function public.review_work_product_claims(
  p_project_id uuid,p_product_id uuid,p_version_id uuid,p_actor_id uuid,p_actor_email text,
  p_before uuid,p_assessment jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  matter public.projects%rowtype;
  product public.work_products%rowtype;
  draft public.work_product_versions%rowtype;
  existing public.work_product_claim_assessments%rowtype;
  cursor_row public.work_product_claim_assessments%rowtype;
  entry public.work_product_claim_assessments%rowtype;
  actor_role text;
  selected_index integer := (p_assessment->>'source_index')::integer;
  text_generation uuid;
  request_id uuid := (p_assessment->>'id')::uuid;
  row_data jsonb;
  rows jsonb := '[]'::jsonb;
  next_cursor uuid;
begin
  select * into matter from public.projects where id=p_project_id for share;
  if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  select * into product from public.work_products where id=p_product_id and project_id=p_project_id for share;
  if not found then raise exception 'work_product_missing' using errcode='P0002'; end if;
  if p_assessment is not null then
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
  if p_assessment is not null and actor_role not in ('owner','editor') then
    raise exception 'work_product_edit_denied' using errcode='42501';
  end if;
  select * into draft from public.work_product_versions where work_product_id=p_product_id and id=p_version_id;
  if not found then raise exception 'work_product_version_missing' using errcode='P0002'; end if;

  if p_assessment is not null then
    if coalesce(p_assessment->>'claim_context','')=''
      or strpos(draft.body,p_assessment->>'claim_context')=0
      or strpos(p_assessment->>'claim_context',p_assessment->>'claim')=0 then
      raise exception 'work_product_claim_changed' using errcode='P0001';
    end if;
    if selected_index is not null then
      if selected_index not between 0 and 49 or draft.sources->selected_index is null then
        raise exception 'work_product_claim_source_changed' using errcode='P0001';
      end if;
      text_generation := public.work_product_claim_passage(p_project_id,p_actor_id,p_actor_email,
        draft.sources->selected_index,p_assessment->>'excerpt');
      if text_generation is null then raise exception 'work_product_claim_source_changed' using errcode='P0001'; end if;
    end if;
    select * into existing from public.work_product_claim_assessments where id=request_id;
    if not found then
      if product.current_version_id is distinct from p_version_id then
        raise exception 'work_product_version_changed' using errcode='P0001';
      end if;
      insert into public.work_product_claim_assessments(id,version_id,reviewer_id,claim,claim_context,rationale,state,source_index,text_revision,excerpt)
      values (request_id,p_version_id,p_actor_id,p_assessment->>'claim',p_assessment->>'claim_context',
        p_assessment->>'rationale',p_assessment->>'state',selected_index,text_generation,p_assessment->>'excerpt')
        on conflict do nothing;
      select * into existing from public.work_product_claim_assessments where id=request_id;
    end if;
    if existing.version_id is distinct from p_version_id or existing.reviewer_id is distinct from p_actor_id
      or existing.claim is distinct from p_assessment->>'claim' or existing.claim_context is distinct from p_assessment->>'claim_context'
      or existing.rationale is distinct from p_assessment->>'rationale' or existing.state is distinct from p_assessment->>'state'
      or existing.source_index is distinct from selected_index or existing.text_revision is distinct from text_generation
      or existing.excerpt is distinct from p_assessment->>'excerpt' then
      raise exception 'work_product_claim_request_conflict' using errcode='P0001';
    end if;
  end if;

  if p_before is not null then
    select * into cursor_row from public.work_product_claim_assessments where version_id=p_version_id and id=p_before;
    if not found then raise exception 'work_product_claim_cursor_missing' using errcode='P0002'; end if;
  end if;
  for entry in
    select * from public.work_product_claim_assessments a where a.version_id=p_version_id and (
      p_before is null or a.created_at<cursor_row.created_at or (a.created_at=cursor_row.created_at and a.id>cursor_row.id)
    ) order by a.created_at desc,a.id limit 21
  loop
    if jsonb_array_length(rows)=20 then
      next_cursor := (rows->19->>'id')::uuid;
      exit;
    end if;
    row_data := jsonb_build_object('id',entry.id,'reviewer_id',entry.reviewer_id,'created_at',entry.created_at,'state',entry.state);
    if entry.source_index is not null and public.work_product_claim_passage(p_project_id,p_actor_id,p_actor_email,
      draft.sources->entry.source_index,entry.excerpt) is distinct from entry.text_revision then
      row_data := row_data || jsonb_build_object('evidence_status','unavailable');
    else
      row_data := row_data || jsonb_build_object('claim',entry.claim,'claim_context',entry.claim_context,
        'rationale',entry.rationale,'excerpt',entry.excerpt,'source_index',entry.source_index,
        'evidence_status',case
          when exists(select 1 from public.work_product_source_replacements r join public.work_product_versions next on next.id=r.version_id
            where next.work_product_id=p_product_id and next.based_on_version_id=p_version_id and r.previous_index=entry.source_index) then 'superseded'
          when p_version_id is distinct from product.current_version_id then 'historical'
          else 'current' end);
    end if;
    rows := rows || jsonb_build_array(row_data);
  end loop;
  return jsonb_build_object('items',rows,'next_cursor',next_cursor,
    'can_record',product.current_version_id=p_version_id and actor_role in ('owner','editor'));
end;
$$;
revoke all on function public.review_work_product_claims(uuid,uuid,uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.review_work_product_claims(uuid,uuid,uuid,uuid,text,uuid,jsonb) to service_role;
