-- Disposable PostgREST adapter only. Each request commits independently of the worker.
create schema test_destination;
create table test_destination.ledger (
  call_key text primary key,
  digest text not null,
  payload text not null,
  receipt uuid not null unique default gen_random_uuid()
);

create function public.test_filing_lookup(p_key text, p_digest text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item test_destination.ledger%rowtype;
begin
  select * into item from test_destination.ledger where call_key=p_key;
  if found and item.digest<>p_digest then raise exception 'key_conflict'; end if;
  return jsonb_build_object('key',p_key,'digest',p_digest,'receipt',item.receipt);
end;
$$;
revoke all on function public.test_filing_lookup(text,text) from public,anon,authenticated;
grant execute on function public.test_filing_lookup(text,text) to service_role;

create function public.test_filing_accept(
  p_job uuid,p_attempt integer,p_claimed_at timestamptz,p_project uuid,p_catalog jsonb,
  p_key text,p_digest text,p_payload text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  permitted jsonb;
begin
  -- Check the live fence again at the destination boundary, including the actual bytes.
  permitted := public.research_filing_step(p_job,p_attempt,p_claimed_at,p_project,p_catalog,'dispatch');
  if permitted is null then return null; end if;
  if permitted->>'key' is distinct from p_key or permitted->>'digest' is distinct from p_digest
    or permitted->>'payload' is distinct from p_payload then raise exception 'changed_payload'; end if;
  insert into test_destination.ledger(call_key,digest,payload) values(p_key,p_digest,p_payload)
    on conflict (call_key) do nothing;
  return public.test_filing_lookup(p_key,p_digest);
end;
$$;
revoke all on function public.test_filing_accept(uuid,integer,timestamptz,uuid,jsonb,text,text,text) from public,anon,authenticated;
grant execute on function public.test_filing_accept(uuid,integer,timestamptz,uuid,jsonb,text,text,text) to service_role;
