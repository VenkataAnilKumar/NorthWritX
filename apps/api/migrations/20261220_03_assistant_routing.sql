-- Migration date: 2026-12-20
-- One-shot, editor-private local inference. No document or tool grants.
create or replace function public.routing_editor(p_project uuid,p_org uuid,p_actor uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare
  matter public.projects%rowtype;
begin
  select p.* into matter from public.projects p join public.organizations o on o.id=p.org_id
    where p.id=p_project and p.org_id=p_org and o.deleted_at is null for share of p,o;
  if not found then return false; end if;
  perform 1 from public.org_members where org_id=p_org and user_id=p_actor for share;
  if not found then return false; end if;
  perform 1 from public.project_org_access_overrides where project_id=p_project and user_id=p_actor for share;
  return coalesce(public.project_access_role(p_project,matter.user_id,p_org,p_actor::text,
    (select email from auth.users where id=p_actor)) in ('owner','editor'),false);
end;
$$;
revoke all on function public.routing_editor(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.record_routing_attempt() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.agent_runs set status=new.status,
    input=case when new.status='failed' then input-'task' else input end,
    events=events || jsonb_build_array(jsonb_build_object('event',
      case when new.status='running' then 'claimed' else 'worker_failed' end,
      'at',clock_timestamp(),'attempt',new.attempts))
    where job_id=new.id and status in ('queued','running') and definition->>'workflow'='suggest@1';
  return new;
end;
$$;
revoke all on function public.record_routing_attempt() from public,anon,authenticated,service_role;
drop trigger if exists record_routing_attempt on public.db_jobs;
create trigger record_routing_attempt after update of status on public.db_jobs
  for each row when (new.kind='assistant.suggest' and new.status in ('running','failed'))
  execute function public.record_routing_attempt();

create or replace function public.assistant_routing_run(
  p_project uuid,p_org uuid,p_actor uuid,p_action text,p_id uuid,p_task text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.agent_runs%rowtype;
  profile constant jsonb := '{"workflow":"suggest@1","agent":"master@1","policy":"local-synthetic@1",
    "provider":"ollama","model":"qwen2.5:3b","max_output_tokens":24,"max_attempts":1}';
  fingerprint text;
  outcome text;
begin
  if not public.routing_editor(p_project,p_org,p_actor) then raise no_data_found; end if;
  if p_action='start' then
    if p_id is null or coalesce(length(p_task),0) not between 1 and 500 then raise exception 'invalid_task'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text||p_project::text,0));
    fingerprint := encode(sha256(convert_to(p_id::text||p_task,'UTF8')),'hex');
    select * into r from public.agent_runs where actor_id=p_actor and project_id=p_project and request_id=p_id for update;
    if found then
      if r.org_id is distinct from p_org or r.definition<>profile or r.original_digest<>fingerprint
        then raise exception 'request_conflict'; end if;
    else
      update public.agent_runs set status='failed',input=input-'task',
          events=events||jsonb_build_array(jsonb_build_object('event','expired','at',clock_timestamp()))
        where actor_id=p_actor and project_id=p_project and definition=profile and status in ('queued','running')
          and created_at<=clock_timestamp()-interval '2 minutes';
      if exists(select from public.agent_runs where actor_id=p_actor and project_id=p_project
        and definition=profile and status in ('queued','running')) then raise exception 'routing_busy'; end if;
      insert into public.agent_runs(actor_id,project_id,org_id,request_id,definition,input,original_digest,status,job_id,events)
        values(p_actor,p_project,p_org,p_id,profile,jsonb_build_object('task',p_task),fingerprint,'queued',gen_random_uuid(),
          jsonb_build_array(jsonb_build_object('event','queued','at',clock_timestamp()))) returning * into r;
      insert into public.db_jobs(id,kind,max_attempts) values(r.job_id,'assistant.suggest',1);
    end if;
  elsif p_action in ('latest','read','cancel') then
    select * into r from public.agent_runs where project_id=p_project and actor_id=p_actor and org_id=p_org
      and definition=profile and (p_action='latest' or id=p_id) order by created_at desc,id desc limit 1 for update;
    if not found then
      if p_action='latest' then return null; end if;
      raise no_data_found;
    end if;
  else raise exception 'invalid_action';
  end if;
  if r.status in ('queued','running') then
    if p_action='cancel' then outcome := 'cancelled';
    elsif r.created_at<=clock_timestamp()-interval '2 minutes' then outcome := 'expired';
    end if;
    if outcome is not null then
      update public.agent_runs set status=case when outcome='cancelled' then 'cancelled' else 'failed' end,
        input=input-'task',events=events||jsonb_build_array(jsonb_build_object('event',outcome,'at',clock_timestamp()))
        where id=r.id returning * into r;
    end if;
  end if;
  return jsonb_build_object('id',r.id,'status',r.status,'created_at',r.created_at,'events',r.events,
    'route',case when r.status='completed' then r.input->'route' end,'model',r.definition->'model');
end;
$$;
revoke all on function public.assistant_routing_run(uuid,uuid,uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.assistant_routing_run(uuid,uuid,uuid,text,uuid,text) to service_role;

-- The lease and authorization must still hold both at model dispatch and when accepting its output.
create or replace function public.assistant_routing_step(
  p_job uuid,p_attempt int,p_claimed_at timestamptz,p_project uuid,p_org uuid,p_action text,p_result jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.agent_runs%rowtype;
  outcome text;
  task text;
begin
  perform 1 from public.db_jobs where id=p_job and kind='assistant.suggest' and status='running'
    and attempts=1 and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return null; end if;
  select * into r from public.agent_runs where job_id=p_job and status='running' and definition->>'workflow'='suggest@1' for update;
  if not found then return null; end if;
  if p_project is distinct from r.project_id or p_org is distinct from r.org_id
      or not public.routing_editor(r.project_id,r.org_id,r.actor_id) then outcome := 'denied';
  elsif r.created_at<=clock_timestamp()-interval '2 minutes' then outcome := 'expired';
  elsif p_action='take' then
    task := r.input->>'task';
    if task is null then return null; end if;
    update public.agent_runs set input=input-'task',
      events=events||jsonb_build_array(jsonb_build_object('event','preparing','at',clock_timestamp()))
      where id=r.id;
    return jsonb_build_object('task',task);
  elsif p_action='check' then return to_jsonb(true);
  elsif p_action='dispatch' and r.events->-1->>'event'='preparing' then
    update public.agent_runs set events=events||jsonb_build_array(jsonb_build_object('event','inference','at',clock_timestamp()))
      where id=r.id;
    return to_jsonb(true);
  elsif p_action='finish' and r.events->-1->>'event'='inference' and p_result->>'route' in ('notice','research','none')
      and (p_result->>'outputTokens')::int between 1 and 24 and (p_result->>'inputTokens')::int between 1 and 2048
      then outcome := 'suggested';
  elsif p_action='fail' and p_result->>'reason' in ('denied','expired','invalid_output','unavailable')
      then outcome := p_result->>'reason';
  else raise exception 'invalid_routing_step';
  end if;
  update public.agent_runs set status=case when outcome='suggested' then 'completed' else 'failed' end,
    input=case when outcome='suggested' then jsonb_build_object('route',p_result->>'route') else '{}'::jsonb end,
    events=events||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('event',outcome,'at',clock_timestamp(),
      'inputTokens',p_result->'inputTokens','outputTokens',p_result->'outputTokens','elapsedMs',p_result->'elapsedMs')))
    where id=r.id;
  return null;
end;
$$;
revoke all on function public.assistant_routing_step(uuid,int,timestamptz,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.assistant_routing_step(uuid,int,timestamptz,uuid,uuid,text,jsonb) to service_role;
