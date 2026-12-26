-- Migration date: 2026-12-21
-- Keep the historical origin on the product, even if the source is withdrawn.
-- The private run ID and reviewer decisions never travel with a shared draft.
alter table public.work_products add column if not exists research_memo_id uuid;
alter table public.work_products add column if not exists research_revision integer;
create unique index if not exists work_products_memo_origin on public.work_products(research_memo_id)
  where research_memo_id is not null;

create or replace function public.research_memo_workspace(
  p_project uuid,p_org uuid,p_actor uuid,p_action text,p_id uuid,p_data jsonb,
  p_case jsonb,p_catalog jsonb,p_enabled boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
  memo uuid;
  product uuid;
  saved jsonb;
  actor_email text;
begin
  if p_action not in ('list','start','read','cancel','retry','draft','revise','assess','approve','folio')
    then raise no_data_found; end if;
  -- The underlying decision locks the run and rechecks the editor, tenant,
  -- approved finding, assessment set and catalog in this transaction.
  result := public.research_ai_run(p_project,p_org,p_actor,
    case when p_action='folio' then 'read' else p_action end,p_id,p_data,p_case,p_catalog,p_enabled);
  if p_action='list' then
    return (select coalesce(jsonb_agg(item || jsonb_build_object(
        'phase',r.input->>'phase','last_event',r.events->-1->>'event',
        'updated_at',r.events->-1->>'at') order by ord),'[]'::jsonb)
      from jsonb_array_elements(result) with ordinality as items(item,ord)
      join public.agent_runs r on r.id=(item->>'id')::uuid);
  end if;
  memo := (result->>'memo_id')::uuid;
  if memo is not null then
    select id into product from public.work_products where project_id=p_project and research_memo_id=memo;
  end if;
  if p_action='folio' then
    if result->>'status' is distinct from 'completed' or memo is null or result->>'checkpoint' is null
      or result->>'checkpoint' is distinct from p_data->>'checkpoint'
      or result->>'revision' is distinct from p_data->>'revision' then
      raise exception 'current_memo_approval_required';
    end if;
    if product is null then
      select email into strict actor_email from auth.users where id=p_actor;
      saved := public.save_work_product_version(p_project,null,p_actor,actor_email,jsonb_build_object(
        'request_id',gen_random_uuid(),'expected_version_id',null,'sources','[]'::jsonb,
        'title','Electronic offer and acceptance · Ontario · '||left(memo::text,8),
        'body',result->'input'->'versions'->-1->>'finding',
        'scope','Synthetic Ontario exercise as of '||(result->'input'->>'as_of'),
        'assumptions','Working copy of research memo '||memo::text||'. Review all changes independently.'));
      product := (saved->'work_product'->>'id')::uuid;
      update public.work_products set research_memo_id=memo,research_revision=(result->>'revision')::integer
        where id=product and project_id=p_project;
      update public.agent_runs set events=events||jsonb_build_array(jsonb_build_object(
        'event','folio_created','at',clock_timestamp(),'revision',revision))
        where id=p_id returning events into strict saved;
      result := jsonb_set(result,'{events}',saved);
    end if;
  end if;
  return result || jsonb_build_object('folio_id',product);
end;
$$;

-- Matter readers can check a shared draft without reading any private run.
create or replace function public.research_folio_current(
  p_project uuid,p_actor uuid,p_product uuid,p_catalog jsonb
) returns boolean language sql security definer set search_path='' as $$
  select exists(
    select 1 from public.work_products w
      join public.projects p on p.id=w.project_id
      join public.organizations o on o.id=p.org_id and o.deleted_at is null
      join public.research_memos m on m.id=w.research_memo_id and m.project_id=p.id
      join public.agent_runs r on r.memo_id=m.id and r.project_id=p.id and r.org_id=o.id
    where p.id=p_project and w.id=p_product and r.status='completed' and r.revision=w.research_revision
      and public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,
          (select email from auth.users where id=p_actor)) is not null
      and m.finding=r.input->'versions'->-1->>'finding'
      and r.input->>'catalog_hash'=encode(sha256(convert_to(public.research_run_sources(r.input,p_catalog)::text,'UTF8')),'hex')
      and (select count(*) from public.research_assessments a where a.memo_id=m.id)=6
      and (select count(*) from public.research_assessments a where a.memo_id=m.id
          and a.state='verified' and (r.input->'assessment_ids') ? a.id::text)=6
  );
$$;
revoke all on function public.research_memo_workspace(uuid,uuid,uuid,text,uuid,jsonb,jsonb,jsonb,boolean),
  public.research_folio_current(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.research_memo_workspace(uuid,uuid,uuid,text,uuid,jsonb,jsonb,jsonb,boolean),
  public.research_folio_current(uuid,uuid,uuid,jsonb) to service_role;
