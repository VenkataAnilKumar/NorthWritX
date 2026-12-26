-- Migration date: 2026-12-20
-- Private drafts are distinct from Folio revisions and never travel in queue payloads.
alter table public.agent_runs add column if not exists prepared_report jsonb;
alter table public.agent_runs add column if not exists report_id uuid references public.work_products(id) on delete set null;

-- Reuse the run attempt trail, including the queue's terminal abandoned-job sweep.
drop trigger if exists record_notice_attempt on public.db_jobs;
create trigger record_notice_attempt after update of status on public.db_jobs
  for each row when (new.kind='contract.notice' and new.status in ('running','failed','pending'))
  execute function public.record_research_attempt();

create or replace function public.notice_run_evidence_current(r public.agent_runs)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  snapshot jsonb := r.input->'snapshot';
  live jsonb;
begin
  perform 1 from public.work_products w join public.projects p on p.id=w.project_id
    where w.project_id=r.project_id and p.org_id is not distinct from r.org_id
      and w.id=(r.input->>'product_id')::uuid and w.current_version_id=(r.input->>'version_id')::uuid
    for share of w,p nowait;
  if not found then return false; end if;
  live := public.capture_work_product_notice_evidence(r.project_id,r.actor_id,
    (select email from auth.users where id=r.actor_id),
    (snapshot->>'playbook_id')::uuid,snapshot->>'rule_id',snapshot->'sources',null);
  return live is not distinct from snapshot;
exception when sqlstate 'P0001' or no_data_found or insufficient_privilege then return false;
end;
$$;
revoke all on function public.notice_run_evidence_current(public.agent_runs) from public,anon,authenticated,service_role;

create or replace function public.notice_run_checkpoint(r public.agent_runs)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_array(r.id,r.actor_id,r.org_id,r.project_id,r.definition,
    r.input,r.revision,r.prepared_report,extract(epoch from r.review_until))::text,'UTF8')),'hex');
$$;
revoke all on function public.notice_run_checkpoint(public.agent_runs) from public,anon,authenticated,service_role;

-- One job prepares one report. A reclaimed job cannot publish twice or consume the editor's decision.
create or replace function public.prepare_notice_run(
  p_job uuid,p_attempt integer,p_claimed_at timestamptz,p_report jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.db_jobs%rowtype;
  r public.agent_runs%rowtype;
  outcome text;
begin
  select * into j from public.db_jobs where id=p_job and kind='contract.notice'
    and status='running' and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return null; end if;
  select * into r from public.agent_runs where job_id=j.id and status='running'
    and definition->>'workflow'='contract-notice@1' for update;
  if not found then return null; end if;
  if j.claimed_at <= clock_timestamp()-interval '600 seconds' then raise exception 'expired_notice_claim'; end if;
  if not public.notice_run_evidence_current(r) then
    r.status := 'partial';
    outcome := 'scope_changed';
  elsif p_report is null then
    return jsonb_build_object('id',r.id,'product_id',r.input->'product_id','version_id',r.input->'version_id',
      'finding',r.input->'finding');
  else
    if p_report->>'request_id' is distinct from r.id::text then raise exception 'invalid_report'; end if;
    r.prepared_report := p_report;
    r.review_until := clock_timestamp()+interval '30 minutes';
    r.checkpoint := public.notice_run_checkpoint(r);
    r.status := 'review';
    outcome := 'prepared';
  end if;
  update public.agent_runs set status=r.status,prepared_report=r.prepared_report,
    review_until=r.review_until,checkpoint=r.checkpoint,events=events || jsonb_build_array(
      jsonb_build_object('event',outcome,'attempt',p_attempt,'revision',r.revision,'at',clock_timestamp()))
    where id=r.id;
  return null;
end;
$$;
revoke all on function public.prepare_notice_run(uuid,integer,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.prepare_notice_run(uuid,integer,timestamptz,jsonb) to service_role;

create or replace function public.contract_notice_run(
  p_project uuid,p_actor uuid,p_product uuid,p_version uuid,p_run uuid,p_action text,p_data jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.agent_runs%rowtype;
  project public.projects%rowtype;
  actor_email text;
  scope jsonb;
  fingerprint text;
  event_name text;
  current_scope boolean;
  expired boolean;
  saved jsonb;
  definition_v1 constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
begin
  if p_action not in ('start','list') then
    select * into strict r from public.agent_runs where id=p_run and actor_id=p_actor
      and project_id=p_project and definition=definition_v1 and input->>'product_id'=p_product::text
      and input->>'version_id'=p_version::text for update;
  end if;
  select * into strict project from public.projects where id=p_project for share;
  select email into strict actor_email from auth.users where id=p_actor;
  if (r.id is not null and r.org_id is distinct from project.org_id) or coalesce(public.project_access_role(
    project.id,project.user_id,project.org_id,p_actor::text,actor_email),'') not in ('owner','editor') then
    raise no_data_found;
  end if;
  if p_action='list' then
    return (select coalesce(jsonb_agg(item order by created_at desc,id desc),'[]') from (
      select id,status,created_at from public.agent_runs where project_id=p_project and actor_id=p_actor
        and org_id is not distinct from project.org_id and definition=definition_v1
        and input->>'product_id'=p_product::text and input->>'version_id'=p_version::text
        order by created_at desc,id desc limit 25
    ) item);
  end if;
  if p_action='start' then
    scope := jsonb_build_object('product_id',p_product,'version_id',p_version,'snapshot',p_data->'snapshot',
      'finding',p_data->'finding');
    fingerprint := encode(sha256(convert_to(scope::text,'UTF8')),'hex');
    insert into public.agent_runs(actor_id,project_id,org_id,request_id,definition,input,original_digest,status,job_id)
      values(p_actor,p_project,project.org_id,(p_data->>'request_id')::uuid,definition_v1,scope,fingerprint,'queued',gen_random_uuid())
      on conflict(actor_id,project_id,request_id) do nothing returning * into r;
    if found then
      event_name := 'confirmed';
    else
      select * into strict r from public.agent_runs where actor_id=p_actor and project_id=p_project
        and request_id=(p_data->>'request_id')::uuid and org_id is not distinct from project.org_id;
      if r.definition<>definition_v1 or r.original_digest<>fingerprint then raise exception 'request_conflict'; end if;
    end if;
  end if;

  current_scope := public.notice_run_evidence_current(r);
  if p_action='start' and not current_scope then raise exception 'scope_changed';
  elsif p_action in ('read','start') then null;
  elsif r.revision is distinct from (p_data->>'revision')::integer then raise exception 'stale_revision';
  elsif p_action='cancel' and r.status<>'completed' then
    if r.status<>'cancelled' then
      r.status := 'cancelled';
      r.prepared_report := null;
      r.checkpoint := null;
      event_name := 'cancelled';
    end if;
  elsif p_action='save' and r.status in ('review','completed') and r.checkpoint=p_data->>'checkpoint' then
    if r.status='review' then
      if not current_scope or r.review_until<=clock_timestamp() or r.prepared_report is null
          or r.checkpoint is distinct from public.notice_run_checkpoint(r) then
        r.status := 'partial';
        r.checkpoint := null;
        r.prepared_report := null;
        event_name := case when r.review_until<=clock_timestamp() then 'expired' else 'scope_changed' end;
      else
        saved := public.save_work_product_notice_report(p_project,p_actor,actor_email,
          r.prepared_report,p_product,p_version,r.input->'snapshot');
        r.report_id := (saved->'work_product'->>'id')::uuid;
        r.prepared_report := null;
        r.status := 'completed';
        event_name := 'saved';
      end if;
    end if;
  elsif p_action='retry' and current_scope and r.revision<5 and
    (r.status in ('failed','partial') or (r.status='review' and r.review_until<=clock_timestamp())) then
    r.revision := r.revision+1;
    r.job_id := gen_random_uuid();
    r.status := 'queued';
    r.prepared_report := null;
    r.review_until := null;
    r.checkpoint := null;
    event_name := 'retried';
  else raise exception 'run_conflict';
  end if;
  if event_name is not null then
    update public.agent_runs set status=r.status,job_id=r.job_id,revision=r.revision,prepared_report=r.prepared_report,
      review_until=r.review_until,checkpoint=r.checkpoint,report_id=r.report_id,
      events=r.events || jsonb_build_array(jsonb_build_object('event',event_name,'revision',r.revision,
        'at',clock_timestamp(),'actor',p_actor,'checkpoint',p_data->>'checkpoint'))
      where id=r.id returning * into r;
    if r.status='queued' then
      insert into public.db_jobs(id,kind,max_attempts) values(r.job_id,'contract.notice',3);
    end if;
  end if;
  expired := coalesce(r.status='review' and r.review_until<=clock_timestamp(),false);
  return jsonb_build_object('id',r.id,'created_at',r.created_at,'status',r.status,
    'revision',r.revision,'events',r.events,'report_id',r.report_id,'current_scope',current_scope,
    'expired',expired,
    'review_until',r.review_until,'checkpoint',case when current_scope and not expired then r.checkpoint end,
    'finding',case when current_scope and not expired and r.status='review' then r.input->'finding' end,
    'report',case when current_scope and not expired and r.status='review' then r.prepared_report->>'body' end);
end;
$$;
revoke all on function public.contract_notice_run(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.contract_notice_run(uuid,uuid,uuid,uuid,uuid,text,jsonb) to service_role;
