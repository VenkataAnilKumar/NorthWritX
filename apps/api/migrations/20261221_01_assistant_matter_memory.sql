-- Migration date: 2026-12-21
-- Only private workflow runs may hold references. Never copy the file into a job or history.
create index if not exists agent_routing_memory on public.agent_runs(project_id)
  where definition->>'workflow'='suggest@1' and input ? 'memory';

create or replace function public.invalidate_routing_memory() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.scope <> 'project' then return null; end if;
  if tg_op='UPDATE' and new.enabled and new.revision=old.revision and new.epoch=old.epoch
      and new.content=old.content and new.project_id is not distinct from old.project_id
      and new.scope=old.scope then return null; end if;
  update public.agent_runs set
    status=case when status in ('queued','running','completed') then 'failed' else status end,
    input='{}'::jsonb,
    events=events||jsonb_build_array(jsonb_build_object('event','memory_changed','at',clock_timestamp()))
    where project_id=old.project_id and definition->>'workflow'='suggest@1'
      and input ? 'memory' and input->'memory'->>'file'=old.id::text;
  return null;
end;
$$;
revoke all on function public.invalidate_routing_memory() from public,anon,authenticated,service_role;
drop trigger if exists invalidate_routing_memory on public.memory_files;
create trigger invalidate_routing_memory after update or delete on public.memory_files
  for each row execute function public.invalidate_routing_memory();

-- The run lock serializes these reads with source invalidation. Do not acquire
-- another file lock after locking the run (a memory writer takes them in reverse).
create or replace function public.routing_memory_line(p_project uuid,p_ref jsonb)
returns text language sql stable security invoker set search_path='' as $$
  select split_part(f.content,E'\n',(p_ref->>'line')::int)
  from public.memory_files f where f.scope='project' and f.project_id=p_project and f.enabled
    and f.id=(p_ref->>'file')::uuid and f.revision=(p_ref->>'revision')::bigint
    and f.epoch=(p_ref->>'epoch')::bigint;
$$;
revoke all on function public.routing_memory_line(uuid,jsonb) from public,anon,authenticated,service_role;

drop function if exists public.assistant_routing_run(uuid,uuid,uuid,text,uuid,text);
create or replace function public.assistant_routing_run(
  p_project uuid,p_org uuid,p_actor uuid,p_action text,p_id uuid,p_task text,p_memory jsonb default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.agent_runs%rowtype;
  profile constant jsonb := '{"workflow":"suggest@1","agent":"master@1","policy":"local-synthetic@1",
    "provider":"ollama","model":"qwen2.5:3b","max_output_tokens":24,"max_attempts":1}';
  fingerprint text;
  ref jsonb;
  selected_line text;
  outcome text;
begin
  if not public.routing_editor(p_project,p_org,p_actor) then raise no_data_found; end if;
  if p_action='start' then
    if p_id is null or coalesce(length(p_task),0) not between 1 and 500 then raise exception 'invalid_task'; end if;
    if p_memory is not null then
      -- Lock before inserting so even an edit concurrent with the first start sees this run.
      select jsonb_build_object('file',f.id,'epoch',f.epoch,'revision',f.revision,'line',p_memory->'line'),
        split_part(f.content,E'\n',(p_memory->>'line')::int) into ref,selected_line
        from public.memory_files f where f.scope='project' and f.project_id=p_project and f.enabled
          and f.revision=(p_memory->>'revision')::bigint and f.content_sha256=p_memory->>'hash'
          and (p_memory->>'line')::int between 1 and 16384 for share;
      if not found or selected_line is null or selected_line !~ '[^[:space:]]' or length(selected_line)>240 then
        raise exception using errcode='P0003', message='memory_unavailable';
      end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text||p_project::text,0));
    fingerprint := encode(sha256(convert_to(case when ref is null then p_id::text||p_task else jsonb_build_array(p_id,p_task,ref)::text end,'UTF8')),'hex');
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
        values(p_actor,p_project,p_org,p_id,profile,jsonb_strip_nulls(jsonb_build_object('task',p_task,'memory',ref)),fingerprint,'queued',gen_random_uuid(),
          jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('event','queued','at',clock_timestamp(),
            'memoryLine',ref->'line','memoryRevision',ref->'revision')))) returning * into r;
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
  if r.input ? 'memory' and public.routing_memory_line(r.project_id,r.input->'memory') is null then
    update public.agent_runs set status='failed',input='{}'::jsonb,
      events=events||jsonb_build_array(jsonb_build_object('event','memory_changed','at',clock_timestamp()))
      where id=r.id returning * into r;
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
revoke all on function public.assistant_routing_run(uuid,uuid,uuid,text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.assistant_routing_run(uuid,uuid,uuid,text,uuid,text,jsonb) to service_role;

-- The lease and authorization must still hold both at model dispatch and when accepting its output.
create or replace function public.assistant_routing_step(
  p_job uuid,p_attempt int,p_claimed_at timestamptz,p_project uuid,p_org uuid,p_action text,p_result jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.agent_runs%rowtype;
  outcome text;
  task text;
  context_line text;
begin
  perform 1 from public.db_jobs where id=p_job and kind='assistant.suggest' and status='running'
    and attempts=1 and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return null; end if;
  select * into r from public.agent_runs where job_id=p_job and status='running' and definition->>'workflow'='suggest@1' for update;
  if not found then return null; end if;
  if p_project is distinct from r.project_id or p_org is distinct from r.org_id
      or not public.routing_editor(r.project_id,r.org_id,r.actor_id) then outcome := 'denied';
  elsif r.created_at<=clock_timestamp()-interval '2 minutes' then outcome := 'expired';
  elsif r.input ? 'memory' and public.routing_memory_line(r.project_id,r.input->'memory') is null then
    outcome := 'memory_changed';
  elsif p_action='take' then
    if r.input ? 'memory' then context_line := public.routing_memory_line(r.project_id,r.input->'memory'); end if;
    task := r.input->>'task';
    if task is null then return null; end if;
    update public.agent_runs set input=input-'task',
      events=events||jsonb_build_array(jsonb_build_object('event','preparing','at',clock_timestamp()))
      where id=r.id;
    return jsonb_strip_nulls(jsonb_build_object('task',task,'memory',context_line));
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
    input=case when outcome='suggested' then (input-'task')||jsonb_build_object('route',p_result->>'route') else '{}'::jsonb end,
    events=events||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('event',outcome,'at',clock_timestamp(),
      'inputTokens',p_result->'inputTokens','outputTokens',p_result->'outputTokens','elapsedMs',p_result->'elapsedMs')))
    where id=r.id;
  return null;
end;
$$;
revoke all on function public.assistant_routing_step(uuid,int,timestamptz,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.assistant_routing_step(uuid,int,timestamptz,uuid,uuid,text,jsonb) to service_role;
