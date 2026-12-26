-- Migration date: 2026-12-21
-- Navigation metadata only. Content and decisions still use the pinned workflow RPCs.
create or replace function public.matter_agent_runs(
  p_project uuid, p_actor uuid, p_memo_org uuid, p_pending boolean, p_before uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  matter public.projects%rowtype;
  allow_memo boolean := false;
  cursor_time timestamptz;
  contract constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
  memo constant jsonb := '{"workflow":"research-ai@1","agent":"research@2","policy":"ontario-local@1","provider":"ollama","model":"qwen2.5:3b","max_output_tokens":112}';
begin
  select * into strict matter from public.projects where id=p_project for share;
  if coalesce(public.project_access_role(p_project,matter.user_id,matter.org_id,p_actor::text,
    (select email from auth.users where id=p_actor)), '') not in ('owner','editor') then
    raise no_data_found;
  end if;
  if p_memo_org is not null and p_memo_org=matter.org_id then
    allow_memo := public.routing_editor(p_project,p_memo_org,p_actor);
  end if;
  if p_before is not null then
    select created_at into strict cursor_time from public.agent_runs
      where id=p_before and project_id=p_project and actor_id=p_actor
      and org_id is not distinct from matter.org_id and (definition=contract or (allow_memo and definition=memo));
  end if;
  return (select coalesce(jsonb_agg(item order by created_at desc,id desc),'[]'::jsonb)
    from (
      select id, created_at, status, revision, review_until, events->-1->>'event' as last_event,
        case when definition=contract then 'contract' else 'memo' end as agent,
        case when definition=contract then input->>'product_id' end as product_id,
        case when definition=contract then input->>'version_id' end as version_id,
        case when definition=memo then input->>'phase' end as phase
      from public.agent_runs
      where project_id=p_project and actor_id=p_actor and org_id is not distinct from matter.org_id
        and (definition=contract or (allow_memo and definition=memo))
        and (not p_pending or (status='review' and checkpoint is not null and review_until>statement_timestamp()))
        and (p_before is null or (created_at,id)<(cursor_time,p_before))
      order by created_at desc,id desc limit 26
    ) item);
end;
$$;
revoke all on function public.matter_agent_runs(uuid,uuid,uuid,boolean,uuid) from public,anon,authenticated;
grant execute on function public.matter_agent_runs(uuid,uuid,uuid,boolean,uuid) to service_role;
