-- Migration date: 2026-12-17
create table if not exists public.work_product_notice_evidence (
  version_id uuid primary key references public.work_product_versions(id) on delete cascade,
  origin_version_id uuid not null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object')
);
alter table public.work_product_notice_evidence enable row level security;
revoke all on public.work_product_notice_evidence from public, anon, authenticated, service_role;

-- The selected rule alone is fingerprinted. Its siblings can change without
-- disturbing the snapshot. The document head and cited version can differ.
create or replace function public.work_product_notice_evidence_snapshot(
  p_project_id uuid, p_actor_id uuid, p_actor_email text,
  p_playbook_id uuid, p_rule_id text, p_sources jsonb, p_rule jsonb
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  book public.playbooks%rowtype;
  matched_rules jsonb;
  selected_rule jsonb;
  ref jsonb;
  head_id uuid;
  refs jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources) <> 2 then
    raise exception 'notice_evidence_invalid' using errcode='P0001';
  end if;
  select b.* into book from public.playbooks b join public.projects p on p.id=p_project_id
    where b.id=p_playbook_id and b.org_id is not distinct from p.org_id
    for share of b nowait;
  if not found then raise exception 'notice_rule_unavailable' using errcode='P0001'; end if;
  select jsonb_agg(rule) into matched_rules from (
    select value as rule from jsonb_array_elements(book.content_json->'rules')
    union all
    select rule.value from jsonb_array_elements(book.content_json->'topics') topic
      cross join lateral jsonb_array_elements(topic.value->'rules') rule
  ) all_rules where rule->>'id'=p_rule_id;
  if coalesce(jsonb_array_length(matched_rules),0) <> 1 then
    raise exception 'notice_rule_unavailable' using errcode='P0001';
  end if;
  selected_rule := jsonb_build_object('name',book.name,'rule',matched_rules->0);
  if p_rule is not null and p_rule is distinct from selected_rule then
    raise exception 'notice_rule_changed' using errcode='P0001';
  end if;
  for ref in select value from jsonb_array_elements(p_sources) order by value->>'document_id',value->>'version_id' loop
    select d.current_version_id into head_id
    from public.documents d join public.document_versions v on v.document_id=d.id
      join public.document_version_texts t on t.version_id=v.id and t.source_revision=v.text_revision
    where d.id=(ref->>'document_id')::uuid and d.project_id=p_project_id
      and d.archived_at is null and d.current_version_id is not null
      and v.id=(ref->>'version_id')::uuid and v.deleted_at is null and v.storage_path is not null
      and v.content_sha256=ref->>'content_sha256' and t.source_sha256=v.content_sha256
      and t.source_revision=(ref->>'text_revision')::uuid and t.status='ready' and t.extractor_version=1
      and coalesce(t.textless_page_count,0)=0
      and public.document_text_access(d.id,p_actor_id::text,p_actor_email)
    for share of d,v,t nowait;
    if not found then raise exception 'notice_source_changed' using errcode='P0001'; end if;
    refs := refs || jsonb_build_array(jsonb_build_object(
      'document_id',ref->'document_id','version_id',ref->'version_id',
      'content_sha256',ref->'content_sha256','text_revision',ref->'text_revision',
      'head_version_id',head_id));
  end loop;
  return jsonb_build_object('playbook_id',p_playbook_id,'rule_id',p_rule_id,
    'rule_sha256',encode(sha256(convert_to(selected_rule::text,'UTF8')),'hex'),'sources',refs);
end;
$$;
revoke all on function public.work_product_notice_evidence_snapshot(uuid,uuid,text,uuid,text,jsonb,jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.capture_work_product_notice_evidence(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_playbook_id uuid, p_rule_id text,
  p_sources jsonb, p_rule jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  matter public.projects%rowtype;
  book public.playbooks%rowtype;
  actor_role text;
  org_role text;
  book_grant text;
begin
  select * into matter from public.projects where id=p_project_id for share nowait;
  if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  if matter.org_id is null then
    perform 1 from public.project_access_grants where project_id=p_project_id and email=lower(p_actor_email) for share nowait;
  else
    perform 1 from public.organizations where id=matter.org_id and deleted_at is null for share nowait;
    if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
    select role into org_role from public.org_members where org_id=matter.org_id and user_id=p_actor_id for share nowait;
    perform 1 from public.project_org_access_overrides where project_id=p_project_id and user_id=p_actor_id for share nowait;
  end if;
  actor_role := public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor_id::text,p_actor_email);
  if actor_role is null then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  if actor_role not in ('owner','editor') then raise exception 'work_product_edit_denied' using errcode='42501'; end if;

  select * into book from public.playbooks where id=p_playbook_id and org_id is not distinct from matter.org_id for share nowait;
  if not found then raise exception 'notice_rule_unavailable' using errcode='P0001'; end if;
  if matter.org_id is null then
    select role into book_grant from public.playbook_shares
      where playbook_id=p_playbook_id and shared_with_email=lower(trim(p_actor_email)) for share nowait;
  else
    if org_role is null then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
    select role into book_grant from public.playbook_org_access_overrides
      where playbook_id=p_playbook_id and user_id=p_actor_id for share nowait;
  end if;
  if book.user_id is distinct from p_actor_id and book_grant is distinct from 'owner'
      and not coalesce(org_role='owner' and book.visibility='organization',false) then
    raise exception 'notice_playbook_owner_required' using errcode='42501';
  end if;
  return public.work_product_notice_evidence_snapshot(
    p_project_id,p_actor_id,p_actor_email,p_playbook_id,p_rule_id,p_sources,p_rule);
end;
$$;

create or replace function public.save_work_product_notice_report(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_payload jsonb,
  p_origin_product_id uuid, p_origin_version_id uuid, p_snapshot jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  live_snapshot jsonb;
  origin_sources jsonb;
  recorded public.work_product_notice_evidence%rowtype;
  saved jsonb;
  report_id uuid;
  pinned jsonb;
begin
  live_snapshot := public.capture_work_product_notice_evidence(p_project_id,p_actor_id,p_actor_email,
    (p_snapshot->>'playbook_id')::uuid,p_snapshot->>'rule_id',p_snapshot->'sources',null);
  if live_snapshot is distinct from p_snapshot then
    raise exception 'notice_evidence_changed' using errcode='P0001';
  end if;
  select v.sources into origin_sources from public.work_products p
    join public.work_product_versions v on v.id=p.current_version_id and v.work_product_id=p.id
    where p.id=p_origin_product_id and p.project_id=p_project_id and v.id=p_origin_version_id
    for share of p nowait;
  if not found then raise exception 'notice_origin_changed' using errcode='P0001'; end if;
  select jsonb_agg(value - 'head_version_id' - 'text_revision' order by value->>'document_id',value->>'version_id')
    into pinned from jsonb_array_elements(live_snapshot->'sources');
  if jsonb_array_length(p_payload->'sources') is distinct from 2
    or exists (select 1 from jsonb_array_elements(pinned) ref where not origin_sources @> jsonb_build_array(ref.value))
    or pinned is distinct from (select jsonb_agg(value - 'locator' order by value->>'document_id',value->>'version_id')
      from jsonb_array_elements(p_payload->'sources')) then
    raise exception 'notice_origin_evidence_changed' using errcode='P0001';
  end if;
  saved := public.save_work_product_version(p_project_id,null,p_actor_id,p_actor_email,p_payload);
  report_id := (saved->'version'->>'id')::uuid;
  if not (saved->>'idempotent')::boolean then
    insert into public.work_product_notice_evidence(version_id,origin_version_id,snapshot)
      values(report_id,p_origin_version_id,live_snapshot);
  end if;
  select * into recorded from public.work_product_notice_evidence where version_id=report_id;
  if recorded.snapshot is distinct from live_snapshot or recorded.origin_version_id is distinct from p_origin_version_id then
    raise exception 'notice_report_request_conflict' using errcode='P0001';
  end if;
  return saved;
end;
$$;

create or replace function public.read_work_product_notice_evidence_status(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_version_id uuid
) returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare
  saved jsonb;
  live_snapshot jsonb;
begin
  select n.snapshot into saved from public.work_product_notice_evidence n
    join public.work_product_versions v on v.id=n.version_id
    join public.work_products w on w.id=v.work_product_id
    join public.projects p on p.id=w.project_id
    where n.version_id=p_version_id and p.id=p_project_id and p.archived_at is null
      and public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email) is not null;
  if not found then return null; end if;
  live_snapshot := public.work_product_notice_evidence_snapshot(p_project_id,p_actor_id,p_actor_email,
    (saved->>'playbook_id')::uuid,saved->>'rule_id',saved->'sources',null);
  if saved=live_snapshot then return 'current'; end if;
  return 'changed_or_unavailable';
exception when sqlstate 'P0001' or lock_not_available then
  return 'changed_or_unavailable';
end;
$$;

revoke all on function public.capture_work_product_notice_evidence(uuid,uuid,text,uuid,text,jsonb,jsonb),
  public.save_work_product_notice_report(uuid,uuid,text,jsonb,uuid,uuid,jsonb),
  public.read_work_product_notice_evidence_status(uuid,uuid,text,uuid)
  from public, anon, authenticated;
grant execute on function public.capture_work_product_notice_evidence(uuid,uuid,text,uuid,text,jsonb,jsonb),
  public.save_work_product_notice_report(uuid,uuid,text,jsonb,uuid,uuid,jsonb),
  public.read_work_product_notice_evidence_status(uuid,uuid,text,uuid)
  to service_role;
