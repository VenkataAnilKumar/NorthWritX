-- Migration date: 2026-12-17
create table if not exists public.work_product_reviewers (
  project_id uuid primary key references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now()
);
create table if not exists public.work_product_review_events (
  position bigint generated always as identity primary key,
  id uuid not null unique default gen_random_uuid(),
  version_id uuid not null references public.work_product_versions(id) on delete cascade,
  action text not null check (action in ('submit','request_changes','approve','invalidated_evidence')),
  actor_id uuid references auth.users(id) on delete set null,
  actor_label text not null,
  reason text check (char_length(reason) <= 2000),
  invalidates_id uuid unique,
  created_at timestamptz not null default now()
);
create index if not exists work_product_review_events_history on public.work_product_review_events(version_id,position desc);
create index if not exists work_product_notice_evidence_book on public.work_product_notice_evidence((snapshot->>'playbook_id'));
create index if not exists work_product_notice_evidence_sources on public.work_product_notice_evidence using gin((snapshot->'sources') jsonb_path_ops);
alter table public.work_product_reviewers enable row level security;
alter table public.work_product_review_events enable row level security;
revoke all on public.work_product_reviewers,public.work_product_review_events from public,anon,authenticated,service_role;

-- Lock the effective access rows before authorizing a reviewer assignment or decision.
create or replace function public.work_product_review_actor_role(
  p_project_id uuid, p_actor_id uuid, p_actor_email text
) returns text language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  matter public.projects%rowtype;
  actor_role text;
begin
  select * into matter from public.projects where id=p_project_id and archived_at is null for share nowait;
  if not found then raise exception 'review_matter_missing' using errcode='P0002'; end if;
  if matter.org_id is null then
    perform 1 from public.project_access_grants where project_id=p_project_id and email=lower(p_actor_email) for share nowait;
  else
    perform 1 from public.organizations where id=matter.org_id and deleted_at is null for share nowait;
    if not found then raise exception 'review_matter_missing' using errcode='P0002'; end if;
    perform 1 from public.org_members where org_id=matter.org_id and user_id=p_actor_id for share nowait;
    perform 1 from public.project_org_access_overrides where project_id=p_project_id and user_id=p_actor_id for share nowait;
  end if;
  actor_role := public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor_id::text,p_actor_email);
  if actor_role is null then raise exception 'review_matter_missing' using errcode='P0002'; end if;
  return actor_role;
end;
$$;
revoke all on function public.work_product_review_actor_role(uuid,uuid,text) from public,anon,authenticated,service_role;

create or replace function public.manage_work_product_reviewer(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_change jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  target_email text := lower(trim(p_change->>'email'));
  target_id uuid;
  result jsonb;
begin
  if public.work_product_review_actor_role(p_project_id,p_actor_id,p_actor_email) <> 'owner' then
    raise exception 'review_manage_requires_owner' using errcode='42501';
  end if;
  if p_change is not null then
    -- Serialize assignments and removals even before the first reviewer exists.
    perform 1 from public.projects where id=p_project_id for update nowait;
    if target_email is null then
      delete from public.work_product_reviewers where project_id=p_project_id;
    else
      select id into target_id from auth.users where lower(email)=target_email and email_confirmed_at is not null for share nowait;
      begin
        if target_id is null or public.work_product_review_actor_role(p_project_id,target_id,target_email) not in ('owner','editor') then
          raise exception 'reviewer_requires_matter_edit_access' using errcode='22023';
        end if;
      exception when no_data_found then
        raise exception 'reviewer_requires_matter_edit_access' using errcode='22023';
      end;
      insert into public.work_product_reviewers(project_id,user_id,assigned_by) values(p_project_id,target_id,p_actor_id)
        on conflict (project_id) do update set user_id=excluded.user_id,assigned_by=excluded.assigned_by,assigned_at=now()
        where work_product_reviewers.user_id is distinct from excluded.user_id;
    end if;
  end if;
  select jsonb_build_object('email',u.email,'assigned_at',r.assigned_at,
    'active',coalesce(public.project_access_role(p.id,p.user_id,p.org_id,u.id::text,u.email) in ('owner','editor'),false))
    into result from public.work_product_reviewers r join auth.users u on r.user_id=u.id
    join public.projects p on p.id=r.project_id where r.project_id=p_project_id;
  return result;
end;
$$;

-- Keep compatible evidence with a successor only after checking its saved pins
-- and the live dependencies. The new immutable revision has its own review.
create or replace function public.save_work_product_review_successor(
  p_project_id uuid,p_work_product_id uuid,p_actor_id uuid,p_actor_email text,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  saved jsonb;
  version_id uuid;
  prior public.work_product_notice_evidence%rowtype;
  live jsonb;
begin
  saved := public.save_work_product_version(p_project_id,p_work_product_id,p_actor_id,p_actor_email,p_payload);
  version_id := (saved->'version'->>'id')::uuid;
  if not (saved->>'idempotent')::boolean then
    select n.* into prior from public.work_product_notice_evidence n
      where n.version_id=(saved->'version'->>'based_on_version_id')::uuid;
    if found and jsonb_array_length(saved->'version'->'sources')=2 and not exists (
      select 1 from jsonb_array_elements(prior.snapshot->'sources') ref
      where not (saved->'version'->'sources') @> jsonb_build_array(ref.value - 'head_version_id' - 'text_revision')
    ) then
      begin
        live := public.work_product_notice_evidence_snapshot(p_project_id,p_actor_id,p_actor_email,
          (prior.snapshot->>'playbook_id')::uuid,prior.snapshot->>'rule_id',prior.snapshot->'sources',null);
        if live=prior.snapshot then
          insert into public.work_product_notice_evidence(version_id,origin_version_id,snapshot)
            values(version_id,prior.origin_version_id,live);
        end if;
      exception when sqlstate 'P0001' or lock_not_available then
        null; -- Preserve the draft even if inherited evidence cannot be verified.
      end;
    end if;
  end if;
  return saved || jsonb_strip_nulls(jsonb_build_object('notice_evidence_status',
    public.read_work_product_notice_evidence_status(p_project_id,p_actor_id,p_actor_email,version_id)));
end;
$$;

create or replace function public.review_work_product_revision(
  p_project_id uuid,p_product_id uuid,p_version_id uuid,p_actor_id uuid,p_actor_email text,p_transition jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  actor_role text;
  product public.work_products%rowtype;
  version public.work_product_versions%rowtype;
  last_event public.work_product_review_events%rowtype;
  retry public.work_product_review_events%rowtype;
  snapshot jsonb;
  live jsonb;
  reviewer uuid;
  author_label text;
  action text := p_transition->>'action';
  request_id uuid := (p_transition->>'request_id')::uuid;
  expected_event_id uuid := (p_transition->>'expected_event_id')::uuid;
  note text := p_transition->>'reason';
  is_current boolean;
  eligible boolean;
begin
  actor_role := public.work_product_review_actor_role(p_project_id,p_actor_id,p_actor_email);
  select * into product from public.work_products where id=p_product_id and project_id=p_project_id;
  if not found then raise exception 'review_product_missing' using errcode='P0002'; end if;
  select * into version from public.work_product_versions where id=p_version_id and work_product_id=product.id;
  if not found then raise exception 'review_version_missing' using errcode='P0002'; end if;
  select n.snapshot into snapshot from public.work_product_notice_evidence n where n.version_id=p_version_id;
  if snapshot is null then
    if p_transition is null then return null; end if;
    raise exception 'reviewable_evidence_required' using errcode='P0001';
  end if;
  select user_id into reviewer from public.work_product_reviewers where project_id=p_project_id for share nowait;
  if p_transition is not null then
    if actor_role not in ('owner','editor') or (action in ('approve','request_changes') and
      (reviewer is distinct from p_actor_id or version.created_by=p_actor_id)) then
      raise exception 'reviewer_permission_required' using errcode='42501';
    end if;
    live := public.work_product_notice_evidence_snapshot(p_project_id,p_actor_id,p_actor_email,
      (snapshot->>'playbook_id')::uuid,snapshot->>'rule_id',snapshot->'sources',null);
    if live is distinct from snapshot then raise exception 'review_evidence_changed' using errcode='P0001'; end if;
    select * into product from public.work_products where id=p_product_id for update nowait;
    if product.current_version_id is distinct from p_version_id then
      raise exception 'review_version_changed' using errcode='P0001';
    end if;
  end if;
  select e.* into last_event from public.work_product_review_events e where version_id=p_version_id order by position desc limit 1;
  if p_transition is not null then
    select e.* into retry from public.work_product_review_events e where e.id=request_id;
    if found then
      if retry.version_id<>p_version_id or retry.actor_id is distinct from p_actor_id
          or retry.action is distinct from action or retry.reason is distinct from note then
        raise exception 'review_request_conflict' using errcode='P0001';
      end if;
    else
      if last_event.id is distinct from expected_event_id or
        not coalesce((action='submit' and last_event.id is null)
          or (action in ('approve','request_changes') and last_event.action in ('submit','invalidated_evidence')),false) then
        raise exception 'review_state_changed' using errcode='P0001';
      end if;
      select coalesce(nullif(left(display_name,200),''),'NorthWrit member') into author_label from public.user_profiles where user_id=p_actor_id;
      insert into public.work_product_review_events(id,version_id,action,actor_id,actor_label,reason)
        values(request_id,p_version_id,action,p_actor_id,coalesce(author_label,'NorthWrit member'),note)
        returning * into last_event;
    end if;
  end if;
  is_current := product.current_version_id=p_version_id;
  eligible := coalesce(public.read_work_product_notice_evidence_status(p_project_id,p_actor_id,p_actor_email,p_version_id)='current',false);
  return jsonb_build_object(
    'state',case last_event.action when 'approve' then 'approved' when 'request_changes' then 'changes_requested'
      when 'submit' then 'in_review' when 'invalidated_evidence' then 'in_review' else 'draft' end,
    'is_current',is_current,'evidence_current',eligible,'event_id',last_event.id,
    'can_submit',is_current and eligible and actor_role in ('owner','editor') and last_event.id is null,
    'can_decide',is_current and eligible and actor_role in ('owner','editor') and reviewer is not distinct from p_actor_id
      and version.created_by is distinct from p_actor_id and coalesce(last_event.action in ('submit','invalidated_evidence'),false),
    'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'actor_label',e.actor_label,
      'reason',e.reason,'created_at',e.created_at) order by e.position desc),'[]'::jsonb)
      from (select * from public.work_product_review_events where version_id=p_version_id order by position desc limit 50) e));
end;
$$;

-- Dependent approvals lose eligibility even if an input is later restored.
-- Writers obtain source locks before deciding, so a mutation and approval
-- can be ordered without relying on asynchronous invalidation.
create or replace function public.invalidate_work_product_review_evidence()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare
  ref jsonb;
  book_id text;
  book_name text;
  book_rules jsonb := '[]'::jsonb;
  reason text;
begin
  case tg_table_name
    when 'documents' then
      ref := jsonb_build_array(jsonb_build_object('document_id',old.id));
      reason := 'A cited document changed or became unavailable.';
    when 'document_versions' then
      ref := jsonb_build_array(jsonb_build_object('version_id',old.id));
      reason := 'A cited document version changed or became unavailable.';
    when 'document_version_texts' then
      ref := jsonb_build_array(jsonb_build_object('version_id',old.version_id,'text_revision',old.source_revision));
      reason := 'The indexed text for a cited version changed or became unavailable.';
    when 'playbooks' then
      book_id := old.id::text;
      reason := 'The selected playbook rule changed or became unavailable.';
      if tg_op='UPDATE' and old.org_id is not distinct from new.org_id then
        book_name := new.name;
        select coalesce(jsonb_agg(rule),'[]'::jsonb) into book_rules from (
          select value as rule from jsonb_array_elements(new.content_json->'rules')
          union all
          select rule.value from jsonb_array_elements(new.content_json->'topics') topic
            cross join lateral jsonb_array_elements(topic.value->'rules') rule
        ) all_rules;
      end if;
  end case;
  insert into public.work_product_review_events(version_id,action,actor_label,reason,invalidates_id)
  select n.version_id,'invalidated_evidence','NorthWrit',reason,last_event.id from public.work_product_notice_evidence n
    cross join lateral (select e.id,e.action from public.work_product_review_events e
      where e.version_id=n.version_id order by e.position desc limit 1) last_event
    where ((ref is not null and n.snapshot->'sources' @> ref)
      or (n.snapshot->>'playbook_id'=book_id and
        (select case when count(*)=1 then encode(sha256(convert_to(
          jsonb_build_object('name',book_name,'rule',jsonb_agg(r.value)->0)::text,'UTF8')),'hex') end
          from jsonb_array_elements(book_rules) r where r.value->>'id'=n.snapshot->>'rule_id')
        is distinct from n.snapshot->>'rule_sha256'))
      and last_event.action='approve'
  on conflict (invalidates_id) do nothing;
  return null;
end;
$$;
drop trigger if exists notice_review_document_changed on public.documents;
create trigger notice_review_document_changed after update of current_version_id,archived_at,project_id on public.documents
  for each row when (old.current_version_id is distinct from new.current_version_id or old.archived_at is distinct from new.archived_at
    or old.project_id is distinct from new.project_id) execute function public.invalidate_work_product_review_evidence();
drop trigger if exists notice_review_version_changed on public.document_versions;
create trigger notice_review_version_changed after update of text_revision,content_sha256,deleted_at,storage_path on public.document_versions
  for each row when (old.text_revision is distinct from new.text_revision or old.content_sha256 is distinct from new.content_sha256
    or old.deleted_at is distinct from new.deleted_at or old.storage_path is distinct from new.storage_path)
  execute function public.invalidate_work_product_review_evidence();
drop trigger if exists notice_review_text_changed on public.document_version_texts;
create trigger notice_review_text_changed after update of status,text_content,source_sha256,textless_page_count on public.document_version_texts
  for each row when (old.status='ready' and (old.status is distinct from new.status or old.text_content is distinct from new.text_content
    or old.source_sha256 is distinct from new.source_sha256 or old.textless_page_count is distinct from new.textless_page_count))
  execute function public.invalidate_work_product_review_evidence();
drop trigger if exists notice_review_text_deleted on public.document_version_texts;
create trigger notice_review_text_deleted after delete on public.document_version_texts for each row
  execute function public.invalidate_work_product_review_evidence();
drop trigger if exists notice_review_playbook_changed on public.playbooks;
create trigger notice_review_playbook_changed after update of content_json,name,org_id or delete on public.playbooks
  for each row execute function public.invalidate_work_product_review_evidence();

revoke all on function public.invalidate_work_product_review_evidence() from public,anon,authenticated,service_role;
revoke all on function public.manage_work_product_reviewer(uuid,uuid,text,jsonb),
  public.save_work_product_review_successor(uuid,uuid,uuid,text,jsonb),
  public.review_work_product_revision(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.manage_work_product_reviewer(uuid,uuid,text,jsonb),
  public.save_work_product_review_successor(uuid,uuid,uuid,text,jsonb),
  public.review_work_product_revision(uuid,uuid,uuid,uuid,text,jsonb) to service_role;
