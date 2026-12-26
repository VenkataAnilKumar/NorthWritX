-- Migration date: 2026-12-21
-- The trigger also closes an abandoned final lease when the queue sweeps it.
drop trigger if exists record_memo_attempt on public.db_jobs;
create trigger record_memo_attempt after update of status on public.db_jobs
  for each row when (new.kind='research.draft' and new.status in ('running','failed'))
  execute function public.record_research_attempt();

-- Only the service can submit the admitted catalog, the reviewer identity and
-- versioned draft objects. Workers additionally need the exact active lease.
create or replace function public.research_ai_run(
  p_project uuid,p_org uuid,p_actor uuid,p_action text,p_id uuid,p_data jsonb,
  p_case jsonb,p_catalog jsonb,p_enabled boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  profile constant jsonb := '{"workflow":"research-ai@1","agent":"research@2","policy":"ontario-local@1","provider":"ollama","model":"qwen2.5:3b","max_output_tokens":112}';
  r public.agent_runs%rowtype;
  j public.db_jobs%rowtype;
  worker boolean := p_action in ('take','dispatch','check','finish','fail');
  sources jsonb;
  phase text;
  evt text;
  draft jsonb;
  snapshot jsonb;
  claim jsonb;
  review jsonb;
  actor_email text;
  fingerprint text;
  assessment_ids jsonb := '[]';
  assessment_id uuid;
  allowed boolean;
  i int;
begin
  if worker then
    select * into j from public.db_jobs where id=p_id and kind='research.draft' and status='running'
      and attempts=1 and attempts=(p_data->>'attempt')::int and claimed_at=(p_data->>'claimed_at')::timestamptz for update;
    if not found then return null; end if;
    select * into r from public.agent_runs where job_id=j.id and definition=profile and status='running' for update;
    if not found then return null; end if;
  elsif p_action not in ('start','list') then
    select * into strict r from public.agent_runs where id=p_id and actor_id=p_actor and project_id=p_project
      and org_id=p_org and definition=profile for update;
  end if;
  allowed := (r.id is null or (p_project=r.project_id and p_org=r.org_id and p_actor=r.actor_id))
    and public.routing_editor(p_project,p_org,p_actor);
  if not worker and allowed is not true then raise no_data_found; end if;
  if p_action='list' then
    return (select coalesce(jsonb_agg(t order by created_at desc),'[]') from (
      select id,status,revision,created_at from public.agent_runs where project_id=p_project
        and org_id=p_org and actor_id=p_actor and definition=profile order by created_at desc limit 25
    ) t);
  end if;
  if p_action='start' then
    if p_id is null or public.research_run_sources(p_case,p_catalog) is null then raise exception 'coverage'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text||p_project::text,0));
    p_case := p_case||jsonb_build_object('catalog_hash',
      encode(sha256(convert_to(public.research_run_sources(p_case,p_catalog)::text,'UTF8')),'hex'));
    fingerprint := encode(sha256(convert_to(p_case::text,'UTF8')),'hex');
    select * into r from public.agent_runs where actor_id=p_actor and project_id=p_project and request_id=p_id for update;
    if found then
      if r.org_id is distinct from p_org or r.definition<>profile or r.original_digest<>fingerprint
        then raise exception 'request_conflict'; end if;
    else
      insert into public.agent_runs(actor_id,project_id,org_id,request_id,definition,input,original_digest,status,job_id)
      values(p_actor,p_project,p_org,p_id,profile,p_case||'{"phase":"sources","versions":[],"attempts":0}'::jsonb,
        fingerprint,'review',gen_random_uuid()) returning * into r;
      evt := 'retrieved';
    end if;
    p_action := 'read';
  end if;
  phase := r.input->>'phase';
  sources := public.research_run_sources(r.input,p_catalog);
  if sources is not null and r.input->>'catalog_hash' is distinct from
      encode(sha256(convert_to(sources::text,'UTF8')),'hex') then sources := null; end if;
  if worker and (allowed is not true or p_enabled is not true) then
    evt := 'denied';
  elsif p_action='cancel' and r.status not in ('completed','cancelled') then
    r.status := 'cancelled'; evt := 'cancelled';
  elsif r.status='cancelled' then
    if p_action not in ('read','cancel') then raise exception 'cancelled'; end if;
  elsif sources is null then
    if r.status <> 'partial' then evt := 'source_changed'; end if;
  elsif worker then
    if j.claimed_at<=clock_timestamp()-interval '480 seconds' then evt := 'expired';
    elsif p_action='take' and r.events->-1->>'event'='checking' then evt := 'preparing';
    elsif p_action='dispatch' and r.events->-1->>'event'='preparing' then evt := 'inference';
    elsif p_action='check' then return to_jsonb(true);
    elsif p_action='finish' and r.events->-1->>'event'='inference'
      and (p_data->>'inputTokens')::int between 1 and 2048 and (p_data->>'outputTokens')::int between 1 and 112
      and jsonb_array_length(p_data->'draft'->'claims')=6 and r.input->'versions'='[]'::jsonb then
      r.input := jsonb_set(r.input,'{versions}',jsonb_build_array(p_data->'draft'));
      phase := 'claims'; r.status := 'review'; evt := 'drafted';
    elsif p_action='fail' and p_data->>'reason' in ('unavailable','invalid_output','expired','denied') then evt := p_data->>'reason';
    else return null;
    end if;
  elsif p_action='read' then null;
  elsif p_action='retry' and r.status in ('failed','partial') then
    if r.memo_id is not null then raise exception 'new_run_required'; end if;
    if phase='approval' then phase := 'claims'; end if;
    r.input := r.input||jsonb_build_object('resumed',gen_random_uuid());
    r.status := 'review'; evt := 'reopened';
  elsif p_action='approve' and r.status='completed' and r.checkpoint=p_data->>'checkpoint' then null;
  elsif r.status<>'review' or r.checkpoint is null or r.checkpoint is distinct from p_data->>'checkpoint'
      or r.revision is distinct from (p_data->>'revision')::int then raise exception 'stale_decision';
  elsif r.review_until<=clock_timestamp() then evt := 'expired';
  elsif p_action='draft' and phase='sources' then
    if p_enabled is not true or (r.input->>'attempts')::int>=2 then raise exception 'disabled_or_exhausted'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text||p_project::text,0));
    if exists(select 1 from public.agent_runs where actor_id=p_actor and project_id=p_project and definition=profile
        and status in ('queued','running')) then raise exception 'already_running'; end if;
    r.input := jsonb_set(r.input,'{attempts}',to_jsonb((r.input->>'attempts')::int+1));
    r.status := 'queued'; evt := 'sources_approved'; r.job_id := gen_random_uuid();
  elsif p_action='assess' and phase='claims' and jsonb_array_length(p_data->'checks')=6 then
    if exists(select 1 from jsonb_array_elements(p_data->'checks') a where a->>'state'<>'verified') then
      phase := 'changes'; evt := 'changes_requested';
    else phase := 'approval'; evt := 'assessed'; end if;
    r.input := jsonb_set(r.input,'{versions,-1,checks}',p_data->'checks');
  elsif p_action='revise' and phase in ('changes','claims','approval') and r.revision<5
      and jsonb_array_length(p_data->'draft'->'claims')=6
      and p_data->'draft'->'claims'<>r.input->'versions'->-1->'claims' then
    r.input := jsonb_set(r.input,'{versions}',(r.input->'versions')||jsonb_build_array(p_data->'draft'));
    phase := 'claims'; r.revision := r.revision+1; evt := 'revised';
  elsif p_action='approve' and phase='approval' and r.memo_id is null then
    select email into strict actor_email from auth.users where id=p_actor;
    draft := r.input->'versions'->-1;
    snapshot := (sources->0)||jsonb_build_object('supporting_passages',sources-0);
    r.memo_id := gen_random_uuid();
    perform public.save_research_memo(p_project,p_actor,actor_email,jsonb_build_object('id',r.memo_id,
      'question',r.input->'question','finding',draft->'finding','as_of',r.input->'as_of','passage',snapshot));
    for i in 0..5 loop
      claim := draft->'claims'->i;
      review := draft->'checks'->i;
      if review->>'state' is distinct from 'verified' then raise exception 'review_required'; end if;
      assessment_id := gen_random_uuid();
      perform public.save_research_assessment(p_project,r.memo_id,p_actor,actor_email,review||jsonb_build_object(
        'id',assessment_id,'claim',claim->'text','claim_context',claim->'text',
        'evidence',jsonb_build_array(r.input->'evidence'->((claim->>'source')::int))));
      assessment_ids := assessment_ids||jsonb_build_array(assessment_id);
    end loop;
    r.input := r.input||jsonb_build_object('assessment_ids',assessment_ids);
    r.status := 'completed'; evt := 'approved';
  else raise exception 'invalid_decision';
  end if;
  if r.status='completed' and (not exists(select 1 from public.research_memos m where m.id=r.memo_id
      and m.project_id=p_project and m.finding=r.input->'versions'->-1->>'finding')
      or (select count(*) from public.research_assessments a where a.memo_id=r.memo_id)<>6
      or (select count(*) from public.research_assessments a where a.memo_id=r.memo_id and a.state='verified'
        and (r.input->'assessment_ids') ? a.id::text)<>6) then evt := 'assessment_changed'; end if;
  if evt in ('source_changed','assessment_changed','denied','invalid_output','unavailable','expired') then
    r.status := 'partial';
  end if;
  if evt is not null then
    r.input := jsonb_set(r.input,'{phase}',to_jsonb(phase));
    if r.status='review' then
      r.checkpoint := public.research_checkpoint(r,sources);
      r.review_until := clock_timestamp()+interval '30 minutes';
    elsif r.status<>'completed' then r.checkpoint := null; end if;
    update public.agent_runs set status=r.status,input=r.input,job_id=r.job_id,revision=r.revision,
      memo_id=r.memo_id,checkpoint=r.checkpoint,review_until=r.review_until,
      events=r.events||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('event',evt,'at',clock_timestamp(),
        'revision',r.revision,'inputTokens',p_data->'inputTokens','outputTokens',p_data->'outputTokens',
        'elapsedMs',p_data->'elapsedMs','checkpoint',p_data->'checkpoint')))
      where id=r.id returning * into r;
    if evt='sources_approved' then
      insert into public.db_jobs(id,kind,max_attempts) values(r.job_id,'research.draft',1);
    end if;
  end if;
  if worker then
    if evt='preparing' then return r.input; end if;
    return to_jsonb(r.status='running');
  end if;
  -- Retain the private original for recovery, but never serve its conclusions
  -- without the exact supporting authorities.
  if sources is null then r.input := jsonb_set(r.input,'{versions}','[]'::jsonb); end if;
  return jsonb_build_object('id',r.id,'status',r.status,'revision',r.revision,'input',r.input,
    'events',r.events,'checkpoint',r.checkpoint,'review_until',r.review_until,'memo_id',r.memo_id,
    'model',profile->'model','passages',coalesce(sources,'[]'::jsonb));
end;
$$;
revoke all on function public.research_ai_run(uuid,uuid,uuid,text,uuid,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.research_ai_run(uuid,uuid,uuid,text,uuid,jsonb,jsonb,jsonb,boolean) to service_role;
