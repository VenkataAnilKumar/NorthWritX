-- Migration date: 2026-12-17
create table if not exists public.work_product_approved_exports (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.work_product_versions(id) on delete cascade,
  approval_id uuid not null references public.work_product_review_events(id) on delete cascade,
  exported_by uuid references auth.users(id) on delete set null,
  evidence_sha256 text not null check (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  file_sha256 text not null check (file_sha256 ~ '^[a-f0-9]{64}$'),
  finalized_at timestamptz not null default now()
);
create index if not exists work_product_approved_exports_history
  on public.work_product_approved_exports(version_id,finalized_at desc);
alter table public.work_product_approved_exports enable row level security;
revoke all on public.work_product_approved_exports from public,anon,authenticated,service_role;

alter table public.work_product_review_events drop constraint if exists work_product_review_events_action_check;
alter table public.work_product_review_events add constraint work_product_review_events_action_check
  check (action in ('submit','request_changes','approve','invalidated_evidence','invalidated_authority'));

-- Changing the designated reviewer withdraws the prior decision's authority.
create or replace function public.invalidate_work_product_review_authority()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare
  affected_project uuid;
begin
  if tg_op='UPDATE' and old.user_id is not distinct from new.user_id and old.assigned_at=new.assigned_at then
    return null;
  end if;
  affected_project := case when tg_op='DELETE' then old.project_id else new.project_id end;
  insert into public.work_product_review_events(version_id,action,actor_label,reason,invalidates_id)
  select v.id,'invalidated_authority','NorthWrit','The Matter reviewer designation changed or was removed.',last_event.id
    from public.work_products w join public.work_product_versions v on v.work_product_id=w.id
      cross join lateral (select e.id,e.action from public.work_product_review_events e
        where e.version_id=v.id order by e.position desc limit 1) last_event
    where w.project_id=affected_project and last_event.action='approve'
  on conflict (invalidates_id) do nothing;
  return null;
end;
$$;
revoke all on function public.invalidate_work_product_review_authority() from public,anon,authenticated,service_role;
drop trigger if exists work_product_reviewer_changed on public.work_product_reviewers;
create trigger work_product_reviewer_changed after insert or update of user_id,assigned_at or delete on public.work_product_reviewers
  for each row execute function public.invalidate_work_product_review_authority();

-- Reconcile decisions made before the reviewer designation trigger existed.
insert into public.work_product_review_events(version_id,action,actor_label,reason,invalidates_id)
select v.id,'invalidated_authority','NorthWrit','The Matter reviewer designation changed or was removed.',last_event.id
  from public.work_products w join public.work_product_versions v on v.work_product_id=w.id
    cross join lateral (select e.id,e.action,e.actor_id,e.created_at from public.work_product_review_events e
      where e.version_id=v.id order by e.position desc limit 1) last_event
    left join public.work_product_reviewers r on r.project_id=w.project_id
  where last_event.action='approve' and
    (r.user_id is null or r.user_id is distinct from last_event.actor_id or r.assigned_at>last_event.created_at)
on conflict (invalidates_id) do nothing;

-- Preparation supplies the immutable material to render. Finalization locks
-- the same dependencies, checks the exact approval and records the byte digest.
create or replace function public.authorize_work_product_approved_export(
  p_project_id uuid,p_product_id uuid,p_version_id uuid,p_actor_id uuid,p_actor_email text,
  p_approval_id uuid,p_evidence_sha256 text,p_file_sha256 text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  version public.work_product_versions%rowtype;
  approval public.work_product_review_events%rowtype;
  designation public.work_product_reviewers%rowtype;
  reviewer_email text;
  snapshot jsonb;
  live jsonb;
  evidence_digest text;
  matter_name text;
  export_id uuid;
begin
  if p_approval_id is null
    or ((p_evidence_sha256 is null) <> (p_file_sha256 is null))
    or p_evidence_sha256 !~ '^[a-f0-9]{64}$' or p_file_sha256 !~ '^[a-f0-9]{64}$' then
    raise exception 'approved_export_invalid_request' using errcode='22023';
  end if;
  perform public.work_product_review_actor_role(p_project_id,p_actor_id,p_actor_email);
  select v.* into version from public.work_product_versions v join public.work_products w on w.id=v.work_product_id
    where v.id=p_version_id and w.id=p_product_id and w.project_id=p_project_id;
  if not found then raise exception 'approved_export_version_missing' using errcode='P0002'; end if;
  select * into designation from public.work_product_reviewers where project_id=p_project_id for share nowait;
  if not found then raise exception 'approved_export_reviewer_missing' using errcode='P0001'; end if;
  select email into reviewer_email from auth.users where id=designation.user_id and email_confirmed_at is not null for share nowait;
  if reviewer_email is null then raise exception 'approved_export_reviewer_unavailable' using errcode='P0001'; end if;
  begin
    if public.work_product_review_actor_role(p_project_id,designation.user_id,reviewer_email) not in ('owner','editor') then
      raise exception 'approved_export_reviewer_access' using errcode='P0001';
    end if;
  exception when no_data_found then
    raise exception 'approved_export_reviewer_access' using errcode='P0001';
  end;
  select n.snapshot into snapshot from public.work_product_notice_evidence n where n.version_id=p_version_id;
  if snapshot is null then raise exception 'approved_export_evidence_missing' using errcode='P0001'; end if;
  live := public.work_product_notice_evidence_snapshot(p_project_id,p_actor_id,p_actor_email,
    (snapshot->>'playbook_id')::uuid,snapshot->>'rule_id',snapshot->'sources',null);
  if live is distinct from snapshot then raise exception 'approved_export_evidence_changed' using errcode='P0001'; end if;
  evidence_digest := encode(sha256(convert_to(snapshot::text,'UTF8')),'hex');
  if p_evidence_sha256 is not null and evidence_digest is distinct from p_evidence_sha256 then
    raise exception 'approved_export_snapshot_changed' using errcode='P0001';
  end if;
  -- Decisions and successor saves lock the product row. Source mutations
  -- serialize against the document, text and playbook locks acquired above.
  perform 1 from public.work_products where id=p_product_id and project_id=p_project_id
    and current_version_id=p_version_id for share nowait;
  if not found then raise exception 'approved_export_revision_changed' using errcode='P0001'; end if;
  select e.* into approval from public.work_product_review_events e
    where e.version_id=p_version_id order by e.position desc limit 1;
  if approval.id is distinct from p_approval_id or approval.action is distinct from 'approve'
    or approval.actor_id is distinct from designation.user_id or designation.assigned_at>approval.created_at then
    raise exception 'approved_export_decision_changed' using errcode='P0001';
  end if;
  if p_file_sha256 is not null then
    insert into public.work_product_approved_exports(version_id,approval_id,exported_by,evidence_sha256,file_sha256)
      values(p_version_id,p_approval_id,p_actor_id,evidence_digest,p_file_sha256) returning id into export_id;
    return jsonb_build_object('export_id',export_id);
  end if;
  select name into matter_name from public.projects where id=p_project_id;
  return jsonb_build_object('matter_name',matter_name,'version',to_jsonb(version),'approval',jsonb_build_object(
    'id',approval.id,'reviewer_label',approval.actor_label,'approved_at',approval.created_at,'evidence_sha256',evidence_digest));
end;
$$;
revoke all on function public.authorize_work_product_approved_export(uuid,uuid,uuid,uuid,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.authorize_work_product_approved_export(uuid,uuid,uuid,uuid,text,uuid,text,text) to service_role;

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
          or (action in ('approve','request_changes') and last_event.action in ('submit','invalidated_evidence','invalidated_authority')),false) then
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
      when 'submit' then 'in_review' when 'invalidated_evidence' then 'in_review' when 'invalidated_authority' then 'in_review' else 'draft' end,
    'is_current',is_current,'evidence_current',eligible,'event_id',last_event.id,
    'can_submit',is_current and eligible and actor_role in ('owner','editor') and last_event.id is null,
    'can_decide',is_current and eligible and actor_role in ('owner','editor') and reviewer is not distinct from p_actor_id
      and version.created_by is distinct from p_actor_id and coalesce(last_event.action in ('submit','invalidated_evidence','invalidated_authority'),false),
    'can_export',is_current and eligible and coalesce(last_event.action='approve',false) and exists (
      select 1 from public.work_product_reviewers r join auth.users u on u.id=r.user_id
        join public.projects p on p.id=r.project_id
        where r.project_id=p_project_id and r.user_id=last_event.actor_id and r.assigned_at<=last_event.created_at
          and u.email_confirmed_at is not null
          and public.project_access_role(p.id,p.user_id,p.org_id,u.id::text,u.email) in ('owner','editor')),
    'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'actor_label',e.actor_label,
      'reason',e.reason,'created_at',e.created_at) order by e.position desc),'[]'::jsonb)
      from (select * from public.work_product_review_events where version_id=p_version_id order by position desc limit 50) e));
end;
$$;
