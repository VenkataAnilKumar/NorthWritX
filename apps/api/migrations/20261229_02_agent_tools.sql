-- Migration date: 2026-12-29
-- Administrators can withdraw one optional tool without withdrawing the specialist that uses it.
alter table public.agent_policies drop constraint if exists agent_policies_withdrawn_check;
alter table public.agent_policies add constraint agent_policies_withdrawn_check
  check (array_position(withdrawn,null) is null and withdrawn <@ array['notice-report@1','work-product-drafting@1',
    'findings-drafting@1','terms-critic@1','completeness-critic@1','notice-change@1']);

-- The skill, specialists and optional tools a Contract Review uses. Older handoffs have no critic.
create or replace function public.notice_requirements(p_team jsonb)
returns text[] language sql immutable set search_path='' as $$
  select array_remove(array['notice-report@1',coalesce(p_team->>'drafting','work-product-drafting@1'),
    p_team->>'critic',p_team->>'comparison'],null);
$$;
revoke all on function public.notice_requirements(jsonb) from public,anon,authenticated,service_role;
