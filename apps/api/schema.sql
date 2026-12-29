-- NorthWrit Supabase schema
-- Use this for a fresh Supabase database. Existing deployments should instead
-- apply the dated incremental migration files in backend/migrations that are
-- newer than the version of NorthWrit they currently have deployed.

create extension if not exists "pgcrypto";
create extension if not exists "pg_trgm";

-- ---------------------------------------------------------------------------
-- User profiles
-- ---------------------------------------------------------------------------

create table if not exists public.user_profiles (
  account_deletion_requested_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  email text,
  display_name text,
  profile_photo text constraint user_profiles_profile_photo_check
    check (profile_photo is null or (
      octet_length(profile_photo) <= 699116
      and profile_photo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$'
    )),
  organisation text,
  jurisdiction text,
  practice_setting text
    check (
      practice_setting is null
      or practice_setting in ('private_practice', 'in_house', 'not_practising')
    ),
  professional_title text
    check (
      professional_title is null
      or professional_title in (
        'Partner',
        'Senior Associate',
        'Associate',
        'Law Clerk',
        'Counsel',
        'General Counsel',
        'Legal Counsel',
        'Other'
      )
    ),
  practice_areas text[] not null default '{}'::text[],
  onboarding_version smallint
    check (onboarding_version is null or onboarding_version >= 0),
  password_set_at timestamptz,
  tier text not null default 'Free',
  message_credits_used integer not null default 0,
  credits_reset_date timestamptz not null default (now() + interval '30 days'),
  title_model text,
  tabular_model text,
  memory_curator_model text,
  last_selected_chat_model text,
  last_selected_reasoning_level text check (last_selected_reasoning_level in ('none', 'low', 'medium', 'high', 'xhigh', 'max')),
  subagent_model text,
  subagent_reasoning text check (subagent_reasoning in ('none', 'low', 'medium', 'high', 'xhigh', 'max')),
  quote_model text,
  mfa_on_login boolean not null default false,
  -- Superseded by user_courtlistener_connections.enabled (20261022_01) and
  -- no longer read; kept for a backend that predates that migration.
  legal_research_us boolean not null default true,
  quick_actions_visible boolean not null default true,
  -- Whether each response and subagent shows the model, reasoning effort and
  -- token count it used (Settings > Features).
  response_details_visible boolean not null default false,
  dark_mode boolean not null default false,
  -- Whether projects this user creates start with shared memory enabled. Any
  -- project owner can still turn a given project's memory on or off later.
  project_memory_default boolean not null default true,
  -- Free-form instructions added to the system prompt of every assistant
  -- conversation. Edited in Settings > Personalisation.
  custom_instructions text not null default ''
    constraint user_profiles_custom_instructions_length
    check (char_length(custom_instructions) <= 8000),
  -- Response style preferences from Settings > Personalisation (verbosity,
  -- headers and lists, tone, language) as one JSON object holding only the
  -- choices that differ from the default. The backend owns the defaults and
  -- validates every value, so a new setting needs no migration.
  response_style jsonb not null default '{}'::jsonb
    constraint user_profiles_response_style_check
    check (
      jsonb_typeof(response_style) = 'object'
      and octet_length(response_style::text) <= 2000
    ),
  -- Web search preferences from Settings > Features, stored like
  -- response_style: only the choices that differ from the default.
  web_search jsonb not null default '{}'::jsonb
    constraint user_profiles_web_search_check
    check (
      jsonb_typeof(web_search) = 'object'
      and octet_length(web_search::text) <= 1000
    ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_user_profiles_user
  on public.user_profiles(user_id);

create unique index if not exists user_profiles_email_lower_unique
  on public.user_profiles (lower(email))
  where email is not null and btrim(email) <> '';

create index if not exists idx_user_profiles_email
  on public.user_profiles(email);

-- The profile, then the account's personal organization
-- (ensure_personal_organization, defined with organizations below). Each in
-- a block of its own: neither may block sign-up, nor undo the other.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    insert into public.user_profiles (
      user_id,
      email,
      display_name,
      organisation
    )
    values (
      new.id,
      lower(new.email),
      nullif(left(btrim(coalesce(
        new.raw_user_meta_data ->> 'display_name',
        new.raw_user_meta_data ->> 'full_name',
        new.raw_user_meta_data ->> 'name',
        ''
      )), 200), ''),
      nullif(left(btrim(coalesce(new.raw_user_meta_data ->> 'organisation', '')), 200), '')
    )
    on conflict (user_id) do update
      set email = excluded.email,
          display_name = coalesce(
            nullif(btrim(user_profiles.display_name), ''),
            excluded.display_name
          ),
          organisation = coalesce(
            nullif(btrim(user_profiles.organisation), ''),
            excluded.organisation
          ),
          updated_at = now();
  exception when others then
    -- Never block signup if the profile insert fails.
    null;
  end;
  begin
    perform public.ensure_personal_organization(new.id);
  exception when others then
    -- Nor if this does: the backend creates a missing one when it needs it.
    null;
  end;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create or replace function public.sync_user_password_set(p_user_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  recorded_at timestamptz;
begin
  update public.user_profiles as profile
  set password_set_at = coalesce(profile.password_set_at, now()),
      updated_at = now()
  where profile.user_id = p_user_id
    and exists (
      select 1
      from auth.users as auth_user
      where auth_user.id = p_user_id
        and auth_user.encrypted_password is not null
        and auth_user.encrypted_password::text <> ''
    )
  returning profile.password_set_at into recorded_at;

  return recorded_at;
end;
$$;

revoke all on function public.sync_user_password_set(uuid)
  from public, anon, authenticated;
grant execute on function public.sync_user_password_set(uuid)
  to service_role;

-- Merges a change into one user's response style and returns the result, or
-- null when the user has no profile. A null value in the patch removes that
-- key, which is how a setting returns to its default. Merging in the database
-- keeps two quick changes to different settings from overwriting each other.
create or replace function public.merge_user_response_style(
  p_user_id uuid,
  p_patch jsonb
)
returns jsonb
language sql
set search_path = ''
as $$
  update public.user_profiles
     set response_style = jsonb_strip_nulls(response_style || p_patch),
         updated_at = now()
   where user_id = p_user_id
     and jsonb_typeof(p_patch) = 'object'
  returning response_style;
$$;

revoke all on function public.merge_user_response_style(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.merge_user_response_style(uuid, jsonb)
  to service_role;

-- Merges a change into one user's web search settings and returns the result,
-- or null when the user has no profile. A null value in the patch removes that
-- key, which returns the setting to its default.
create or replace function public.merge_user_web_search(
  p_user_id uuid,
  p_patch jsonb
)
returns jsonb
language sql
set search_path = ''
as $$
  update public.user_profiles
     set web_search = jsonb_strip_nulls(web_search || p_patch),
         updated_at = now()
   where user_id = p_user_id
     and jsonb_typeof(p_patch) = 'object'
  returning web_search;
$$;

revoke all on function public.merge_user_web_search(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.merge_user_web_search(uuid, jsonb)
  to service_role;

create or replace function public.handle_user_email_updated()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  old_email text := lower(btrim(coalesce(old.email, '')));
  new_email text := lower(btrim(coalesce(new.email, '')));
begin
  update public.user_profiles
  set email = lower(new.email),
      updated_at = now()
  where user_id = new.id;

  -- Direct grants are keyed by normalized email, so they belong to whoever
  -- holds that address. When this account's address changes, its grants
  -- follow it: left behind, the person silently loses their shares and
  -- whoever later registers the old address (a reassigned mailbox) inherits
  -- them, Owner grants included. A grant already held by the new address is
  -- kept at the stronger of the two roles.
  if old_email = '' or old_email = new_email then
    return new;
  end if;

  if new_email = '' then
    delete from public.project_access_grants where email = old_email;
    delete from public.chat_access_grants where email = old_email;
    delete from public.tabular_review_access_grants where email = old_email;
    delete from public.workflow_shares where shared_with_email = old_email;
    return new;
  end if;

  update public.project_access_grants as kept
     set role = moved.role, updated_at = now()
    from public.project_access_grants as moved
   where moved.email = old_email
     and kept.email = new_email
     and kept.project_id = moved.project_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.project_access_grants as moved
   where moved.email = old_email
     and exists (
       select 1 from public.project_access_grants as kept
        where kept.project_id = moved.project_id
          and kept.email = new_email
     );
  update public.project_access_grants
     set email = new_email, updated_at = now()
   where email = old_email;

  update public.chat_access_grants as kept
     set role = moved.role, updated_at = now()
    from public.chat_access_grants as moved
   where moved.email = old_email
     and kept.email = new_email
     and kept.chat_id = moved.chat_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.chat_access_grants as moved
   where moved.email = old_email
     and exists (
       select 1 from public.chat_access_grants as kept
        where kept.chat_id = moved.chat_id
          and kept.email = new_email
     );
  update public.chat_access_grants
     set email = new_email, updated_at = now()
   where email = old_email;

  update public.tabular_review_access_grants as kept
     set role = moved.role, updated_at = now()
    from public.tabular_review_access_grants as moved
   where moved.email = old_email
     and kept.email = new_email
     and kept.tabular_review_id = moved.tabular_review_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.tabular_review_access_grants as moved
   where moved.email = old_email
     and exists (
       select 1 from public.tabular_review_access_grants as kept
        where kept.tabular_review_id = moved.tabular_review_id
          and kept.email = new_email
     );
  update public.tabular_review_access_grants
     set email = new_email, updated_at = now()
   where email = old_email;

  update public.workflow_shares as kept
     set role = moved.role
    from public.workflow_shares as moved
   where moved.shared_with_email = old_email
     and kept.shared_with_email = new_email
     and kept.workflow_id = moved.workflow_id
     and (case moved.role when 'owner' then 2 when 'editor' then 1 else 0 end)
       > (case kept.role when 'owner' then 2 when 'editor' then 1 else 0 end);
  delete from public.workflow_shares as moved
   where moved.shared_with_email = old_email
     and exists (
       select 1 from public.workflow_shares as kept
        where kept.workflow_id = moved.workflow_id
          and kept.shared_with_email = new_email
     );
  update public.workflow_shares
     set shared_with_email = new_email
   where shared_with_email = old_email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_email_updated on auth.users;
create trigger on_auth_user_email_updated
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute procedure public.handle_user_email_updated();

-- Short-lived OAuth handoffs let an Office dialog establish a separate,
-- partitioned HttpOnly session in the embedded Word task pane. Supabase tokens
-- are encrypted at rest and the opaque browser-visible ticket is single-use.
create table if not exists public.auth_handoff_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  ticket_hash text not null unique,
  request_id text not null,
  origin text not null,
  encrypted_session text not null,
  session_iv text not null,
  session_tag text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_auth_handoff_tickets_expires
  on public.auth_handoff_tickets(expires_at);

alter table public.auth_handoff_tickets enable row level security;

-- ---------------------------------------------------------------------------
-- Organizations / RBAC (multi-tenant)
-- Defined before projects/documents/workflows/tabular_reviews because those
-- carry an org_id FK to organizations(id). See lib/access.ts for the
-- owner/admin/member enforcement. SSO/SAML/SCIM are intentional extension points
-- (future organizations.sso_config / scim_token).
--
-- Two kinds. A 'team' organization is the one people create, name and invite
-- each other into. A 'personal' one is each person's own: made with their
-- account, holding them alone, as its owner, and never shown as an
-- organization — to its owner it is "Personal". It exists so that all work
-- can come to belong to an organization; until that move is made, personal
-- content is still `org_id is null`.
-- ---------------------------------------------------------------------------

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid references auth.users(id) on delete set null,
  -- No longer read: work in an organization never runs on a member's own
  -- provider key (20261024_01). Kept, always false, so a backend on the
  -- previous release follows the same rule during a deploy.
  allow_personal_api_keys boolean not null default false,
  -- Whether members other than its owners may export, and bulk-delete, their
  -- own work in this organization from Settings > Privacy & Data. Off until
  -- an owner allows it.
  allow_member_exports boolean not null default false,
  allow_member_deletes boolean not null default false,
  -- When the organization's logo (org_logos) was last set, or null for none.
  -- Kept in step by a trigger on org_logos; clients read it to know whether
  -- there is a logo and when to fetch it again.
  logo_updated_at timestamptz,
  kind text not null default 'team'
    constraint organizations_kind_check check (kind in ('team', 'personal')),
  -- Whose personal organization this is; set exactly when it is one.
  -- Deleting the account takes its personal organization with it.
  personal_user_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organizations_personal_owner_check
    check ((kind = 'personal') = (personal_user_id is not null))
);

-- One personal organization per person.
create unique index if not exists organizations_personal_user_key
  on public.organizations(personal_user_id)
  where personal_user_id is not null;

alter table public.organizations enable row level security;

-- Three roles. `owner` is accountable for the org: it alone deletes it and
-- appoints or removes admins and other owners, and several people may hold it.
-- `admin` runs it day to day: invitations, members and settings. `member`
-- collaborates. Owners can open every project and workflow in the org; an
-- admin or member reaches only what they created, what was shared with them,
-- and what is public (see project_access_role). Membership rows are written
-- only by org creation (the creator, as owner) and by invitation acceptance.
create table if not exists public.org_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member'
    check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(org_id, user_id)
);

create index if not exists idx_org_members_user on public.org_members(user_id);
create index if not exists idx_org_members_org on public.org_members(org_id);

alter table public.org_members enable row level security;

-- DB-level guard for "an organization must keep at least one owner". The
-- service layer checks this too, but its read-then-act check races: two
-- concurrent departures of two different owners can both pass and strand the
-- org with nobody able to delete it or appoint anyone. The trigger
-- serializes owner departures per org by locking the organizations row, and
-- steps aside for the two legitimate cascades: org deletion (the org row is
-- already gone in this transaction) and auth-user deletion (the member's auth
-- row is already gone). security definer so the auth.users probe works
-- regardless of the calling role, mirroring handle_new_user.
create or replace function public.org_members_protect_last_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.role <> 'owner' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role = 'owner' then
    return new;
  end if;

  -- Serialize concurrent owner departures on this org. If the org row is
  -- already deleted in this transaction (delete cascade), stand aside.
  perform 1 from public.organizations where id = old.org_id for update;
  if not found then
    return coalesce(new, old);
  end if;

  -- Member's auth user being deleted (cascade from auth.users): stand aside.
  if tg_op = 'DELETE' and not exists (
    select 1 from auth.users where id = old.user_id
  ) then
    return old;
  end if;

  if not exists (
    select 1 from public.org_members
    where org_id = old.org_id and role = 'owner' and user_id <> old.user_id
  ) then
    raise exception 'An organization must keep at least one owner'
      using errcode = '23514';
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists org_members_last_owner_guard on public.org_members;
create trigger org_members_last_owner_guard
  before delete or update of role on public.org_members
  for each row execute procedure public.org_members_protect_last_owner();

-- Invitations. Joining a firm's workspace exposes confidential material, so
-- membership requires the recipient's consent: an admin creates a pending
-- invitation, and org_members only appears when the invited account accepts.
-- A pending invitation grants NOTHING on its own.
--
-- Addressed by normalized email rather than user id so an invitation can be
-- created before the recipient has an account and claimed after they sign up.
-- Expiry is evaluated lazily on read (a pending row past expires_at reports as
-- expired and cannot be accepted), so no sweeper job races the accept path.
create table if not exists public.org_invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role text not null default 'member'
    check (role in ('admin', 'member')),
  invited_by uuid references auth.users(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  expires_at timestamptz not null default (now() + interval '14 days'),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  declined_at timestamptz,
  cancelled_at timestamptz,
  constraint org_invitations_email_lowercase check (email = lower(email))
);

-- One live invitation per (org, email); answered ones may accumulate.
create unique index if not exists org_invitations_active_unique
  on public.org_invitations(org_id, email)
  where status = 'pending';

create index if not exists idx_org_invitations_email
  on public.org_invitations(email) where status = 'pending';
create index if not exists idx_org_invitations_org
  on public.org_invitations(org_id);

alter table public.org_invitations enable row level security;

-- A personal organization has exactly one member: its owner, as owner. This
-- is what "personal" means, so it is held here rather than left to callers.
create or replace function public.org_members_guard_personal()
returns trigger
language plpgsql
set search_path = public
as $$
declare owner_id uuid;
begin
  select o.personal_user_id into owner_id
  from public.organizations o
  where o.id = new.org_id and o.kind = 'personal';
  if not found then
    return new;
  end if;
  if new.user_id is distinct from owner_id or new.role <> 'owner' then
    raise exception 'A personal organization belongs to one person only'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists org_members_personal_guard on public.org_members;
create trigger org_members_personal_guard
  before insert or update on public.org_members
  for each row execute procedure public.org_members_guard_personal();

-- Nobody is invited into one either.
create or replace function public.org_invitations_guard_personal()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (
    select 1 from public.organizations o
    where o.id = new.org_id and o.kind = 'personal'
  ) then
    raise exception 'A personal organization cannot have invitations'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists org_invitations_personal_guard on public.org_invitations;
create trigger org_invitations_personal_guard
  before insert or update of org_id on public.org_invitations
  for each row execute procedure public.org_invitations_guard_personal();

-- Create a person's personal organization if they do not have one, and
-- return its id either way. Safe to call any number of times, and from two
-- sessions at once: the unique index decides, and the loser reads the
-- winner's row.
create or replace function public.ensure_personal_organization(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare org uuid;
begin
  select o.id into org from public.organizations o
  where o.personal_user_id = p_user_id;
  if org is null then
    insert into public.organizations (name, created_by, kind, personal_user_id)
    values ('Personal', p_user_id, 'personal', p_user_id)
    on conflict (personal_user_id) where personal_user_id is not null
    do nothing
    returning id into org;
    if org is null then
      select o.id into org from public.organizations o
      where o.personal_user_id = p_user_id;
    end if;
  end if;
  insert into public.org_members (org_id, user_id, role)
  values (org, p_user_id, 'owner')
  on conflict (org_id, user_id) do nothing;
  return org;
end;
$$;

create table if not exists public.user_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('claude', 'gemini', 'openai', 'mistral', 'openrouter', 'vercel', 'opencode-go', 'bedrock', 'azure', 'azure-foundry', 'vertex', 'xai', 'custom', 'courtlistener', 'brave', 'tavily', 'deepseek')),
  encrypted_key text not null,
  iv text not null,
  auth_tag text not null,
  enabled boolean not null default true,
  -- Non-secret companion to the key: {"region": ...} for Bedrock,
  -- {"endpoint": ...} for Azure OpenAI and Azure AI Foundry,
  -- {"location": ...} for Vertex AI, {"baseUrl": ...} for a custom
  -- OpenAI-compatible endpoint. Null for single-value keys.
  settings jsonb constraint user_api_keys_settings_check
    check (settings is null or jsonb_typeof(settings) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, provider)
);

create index if not exists idx_user_api_keys_user
  on public.user_api_keys(user_id);

alter table public.user_api_keys enable row level security;

-- Provider keys an organization holds for its members.
--
-- Work inside an organization runs on the organization's key for a provider
-- when it has one: the firm pays for it and it is covered by the firm's own
-- terms with the provider. The shape, encryption and `settings` companion
-- are user_api_keys' exactly, so one store reads and writes both
-- (modules/user/user.apiKeyStore.ts).
--
-- For a provider the organization has no key for, its work runs on the
-- deployment's key. It never runs on a member's personal key.
create table if not exists public.org_api_keys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null
    constraint org_api_keys_provider_check
    check (provider in ('claude', 'gemini', 'openai', 'mistral', 'openrouter', 'vercel', 'opencode-go', 'bedrock', 'azure', 'azure-foundry', 'vertex', 'xai', 'custom', 'courtlistener', 'brave', 'tavily', 'deepseek')),
  encrypted_key text not null,
  iv text not null,
  auth_tag text not null,
  enabled boolean not null default true,
  settings jsonb constraint org_api_keys_settings_check
    check (settings is null or jsonb_typeof(settings) = 'object'),
  -- Who saved the key last. Provenance for the organization's admins; the
  -- key outlives the account.
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(org_id, provider)
);

create index if not exists idx_org_api_keys_org
  on public.org_api_keys(org_id);

alter table public.org_api_keys enable row level security;

-- Ordered, user-selected models for API routing gateways. Router slugs are
-- deliberately provider-neutral (for example `openrouter` or `vercel`).
create table if not exists public.user_router_models (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  router text not null
    check (router ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  model_id text not null
    check (
      model_id = btrim(model_id)
      and char_length(model_id) between 1 and 200
      and model_id !~ '\s'
    ),
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, router, model_id)
);

create index if not exists idx_user_router_models_user_router_order
  on public.user_router_models (user_id, router, sort_order, created_at);

alter table public.user_router_models enable row level security;

create or replace function public.replace_user_router_models(
  target_user_id uuid,
  target_router text,
  target_model_ids text[]
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if target_router !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    raise exception 'Invalid router slug';
  end if;

  if coalesce(array_length(target_model_ids, 1), 0) > 50 then
    raise exception 'A router can have at most 50 selected models';
  end if;

  -- Serialize concurrent replacements of the SAME user+router selection.
  -- Two overlapping PATCHes would otherwise interleave delete+insert and one
  -- of them would die on the (user_id, router, model_id) unique constraint.
  -- An advisory xact lock is keyed by an application-chosen value (here a
  -- hash of user+router), blocks only the matching key, and releases itself
  -- at commit/rollback — no table-wide locking, nothing left behind.
  -- hashtextextended (int8, the repo's convention for advisory locks) rather
  -- than hashtext (int4): the wider namespace makes an accidental collision
  -- with an unrelated lock key vastly less likely, and every other advisory
  -- lock in this schema is already keyed the same way.
  perform pg_advisory_xact_lock(
    hashtextextended(target_user_id::text || ':' || target_router, 0)
  );

  delete from public.user_router_models
  where user_id = target_user_id and router = target_router;

  insert into public.user_router_models (
    user_id,
    router,
    model_id,
    sort_order
  )
  select
    target_user_id,
    target_router,
    model_id,
    ordinality - 1
  from unnest(coalesce(target_model_ids, '{}'::text[]))
    with ordinality as selected(model_id, ordinality);
end;
$$;

-- An organization's logo, shown in the sidebar in place of the app's while its
-- workspace is active. In a table of its own so that reading an organization
-- (`select *`, in many places) never carries the image; what organizations
-- carry is logo_updated_at. Base64 text, at most 512 KiB of image.
create table if not exists public.org_logos (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  content_type text not null
    constraint org_logos_content_type_check
    check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  -- 512 KiB of image is 699,052 base64 characters.
  data_base64 text not null
    constraint org_logos_data_size_check
    check (char_length(data_base64) between 1 and 699052),
  -- Who set it last. Provenance for the organization's admins; the logo
  -- outlives the account.
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.org_logos enable row level security;

create or replace function public.sync_org_logo_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- When the organization itself is being deleted this matches no row.
    update public.organizations set logo_updated_at = null
    where id = old.org_id;
    return old;
  end if;
  update public.organizations set logo_updated_at = new.updated_at
  where id = new.org_id;
  return new;
end;
$$;

drop trigger if exists org_logos_sync_updated_at on public.org_logos;
create trigger org_logos_sync_updated_at
  after insert or update or delete on public.org_logos
  for each row execute procedure public.sync_org_logo_updated_at();

-- An organization's own model list for each "model list" provider. Where
-- the organization holds the key (org_api_keys), this list decides which
-- models it may run; a member's own list (user_router_models) still decides
-- for their own key and the deployment's.
create table if not exists public.org_router_models (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  router text not null
    check (router ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  model_id text not null
    check (
      model_id = btrim(model_id)
      and char_length(model_id) between 1 and 200
      and model_id !~ '\s'
    ),
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, router, model_id)
);

create index if not exists idx_org_router_models_org_router_order
  on public.org_router_models (org_id, router, sort_order, created_at);

alter table public.org_router_models enable row level security;

-- Same body as replace_user_router_models, keyed by organization: validate,
-- take an advisory lock on org+router so two overlapping saves cannot
-- interleave their delete+insert, then replace the list.
create or replace function public.replace_org_router_models(
  target_org_id uuid,
  target_router text,
  target_model_ids text[]
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if target_router !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    raise exception 'Invalid router slug';
  end if;

  if coalesce(array_length(target_model_ids, 1), 0) > 50 then
    raise exception 'A router can have at most 50 selected models';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('org:' || target_org_id::text || ':' || target_router, 0)
  );

  delete from public.org_router_models
  where org_id = target_org_id and router = target_router;

  insert into public.org_router_models (
    org_id,
    router,
    model_id,
    sort_order
  )
  select
    target_org_id,
    target_router,
    model_id,
    ordinality - 1
  from unnest(coalesce(target_model_ids, '{}'::text[]))
    with ordinality as selected(model_id, ordinality);
end;
$$;

create table if not exists public.user_mcp_connectors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The workspace this connection is for: an organization, or null for
  -- Personal. Tied to the membership, so it goes when the person leaves.
  org_id uuid,
  name text not null,
  transport text not null default 'streamable_http'
    check (transport in ('streamable_http')),
  server_url text not null,
  auth_type text not null default 'none'
    check (auth_type in ('none', 'bearer', 'oauth')),
  enabled boolean not null default true,
  -- Write tools (user_mcp_connector_tools.requires_confirmation) wait for the
  -- user's approval in the assistant turn when this is set.
  require_write_approval boolean not null default false,
  read_only boolean not null default false,
  tool_policy jsonb not null default '{}'::jsonb,
  encrypted_auth_config text,
  auth_config_iv text,
  auth_config_tag text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_mcp_connectors_workspace_member_fkey
    foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);

create index if not exists idx_user_mcp_connectors_user_workspace
  on public.user_mcp_connectors(user_id, org_id);
create index if not exists idx_user_mcp_connectors_org
  on public.user_mcp_connectors(org_id) where org_id is not null;

alter table public.user_mcp_connectors enable row level security;

create table if not exists public.user_mcp_oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null default gen_random_uuid(),
  connector_id uuid not null references public.user_mcp_connectors(id) on delete cascade,
  encrypted_access_token text,
  access_token_iv text,
  access_token_tag text,
  encrypted_refresh_token text,
  refresh_token_iv text,
  refresh_token_tag text,
  token_type text,
  scope text,
  expires_at timestamptz,
  authorization_server text,
  token_endpoint text,
  client_id text,
  encrypted_client_secret text,
  client_secret_iv text,
  client_secret_tag text,
  resource text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(connector_id)
);

alter table public.user_mcp_oauth_tokens enable row level security;

create table if not exists public.user_mcp_oauth_states (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connector_id uuid not null references public.user_mcp_connectors(id) on delete cascade,
  state_hash text not null unique,
  encrypted_state_config text not null,
  state_config_iv text not null,
  state_config_tag text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_mcp_oauth_states_expires
  on public.user_mcp_oauth_states(expires_at);

alter table public.user_mcp_oauth_states enable row level security;

create table if not exists public.user_mcp_connector_tools (
  id uuid primary key default gen_random_uuid(),
  connector_id uuid not null references public.user_mcp_connectors(id) on delete cascade,
  tool_name text not null,
  openai_tool_name text not null,
  title text,
  description text,
  input_schema jsonb not null default '{"type":"object","properties":{}}'::jsonb,
  output_schema jsonb,
  annotations jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  requires_confirmation boolean not null default false,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(connector_id, tool_name),
  unique(openai_tool_name)
);

create index if not exists idx_user_mcp_connector_tools_connector
  on public.user_mcp_connector_tools(connector_id);

alter table public.user_mcp_connector_tools enable row level security;

create table if not exists public.user_mcp_tool_audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connector_id uuid not null references public.user_mcp_connectors(id) on delete cascade,
  tool_id uuid references public.user_mcp_connector_tools(id) on delete set null,
  tool_name text not null,
  openai_tool_name text not null,
  status text not null check (status in ('ok', 'error')),
  error_message text,
  duration_ms integer not null default 0,
  result_size_chars integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_mcp_tool_audit_logs_user_created
  on public.user_mcp_tool_audit_logs(user_id, created_at desc);

alter table public.user_mcp_tool_audit_logs enable row level security;

-- ---------------------------------------------------------------------------
-- Projects and documents
-- ---------------------------------------------------------------------------

create table if not exists public.projects (
  archived_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  -- Nullable: an organization project outlives the account that created it.
  -- user_id is provenance ("who made this"), not the access rule — that flows
  -- from project_access_grants and org membership (lib/access.ts).
  user_id uuid references auth.users(id) on delete set null,
  -- Multi-tenant: nullable so system/global rows stay valid. The FK is
  -- RESTRICT, so an organization holding projects cannot be deleted at all --
  -- the API answers 409 (lib/orgs.ts deleteOrg) rather than letting the
  -- database strand a firm's matters.
  org_id uuid references public.organizations(id) on delete restrict,
  name text not null,
  cm_number text,
  practice text,
  -- 'private': the creator, the organization's owners and the members it has
  -- been shared with. 'organization': every member of its organization.
  -- Personal projects are always 'private'; they are shared by direct grant.
  visibility text not null default 'private'
    constraint projects_visibility_check
      check (visibility in ('private', 'organization')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint projects_visibility_scope_check
    check (visibility = 'private' or org_id is not null)
);

create index if not exists idx_projects_user
  on public.projects(user_id);

create index if not exists projects_updated_at_idx
  on public.projects(updated_at desc, id);

create index if not exists idx_projects_org
  on public.projects(org_id);

-- ---------------------------------------------------------------------------
-- project_access_grants — direct, role-aware sharing
-- ---------------------------------------------------------------------------
-- Supersedes the roleless projects.shared_with email array, which could say
-- WHO had access but never WHAT they could do: read-only outside counsel and
-- a colleague restructuring the matter were the same grant.
--
-- Keyed by normalized email, not user id. Grant creation requires an existing
-- user profile. Organization projects use their organization membership and
-- override tables exclusively, so these direct grants apply only to personal
-- projects.
create table if not exists public.project_access_grants (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  email text not null,
  role text not null default 'editor'
    check (role in ('owner', 'editor', 'viewer')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(project_id, email),
  constraint project_access_grants_email_lowercase check (email = lower(email))
);

create index if not exists idx_project_access_grants_email
  on public.project_access_grants(email);
create index if not exists idx_project_access_grants_project
  on public.project_access_grants(project_id);

alter table public.project_access_grants enable row level security;

create table if not exists public.project_org_access_overrides (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  role text not null constraint project_org_access_overrides_role_check
    check (role in ('owner', 'editor', 'viewer', 'deny')),
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(project_id, user_id),
  foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);

create index if not exists idx_project_org_access_overrides_user
  on public.project_org_access_overrides(user_id);

alter table public.project_org_access_overrides enable row level security;

-- ---------------------------------------------------------------------------
-- Role resolution, shared by every list RPC
-- ---------------------------------------------------------------------------
-- Resolve exactly one sharing scope in one place instead of once per RPC.
--
-- Organization content is PRIVATE BY DEFAULT. Inside an organization a
-- project or workflow is reachable by, in this order:
--   1. its creator                                  -> owner
--   2. the organization's owners                    -> owner
--      (so no matter is ever orphaned; admins get no standing of their own)
--   3. a member it has been shared with             -> the role they were given
--      ('deny' walls a member off, including from a public item)
--   4. every member, when it is public
--      (visibility = 'organization')                -> editor
-- Everyone resolved here is a CURRENT member of the organization: sharing
-- never reaches outside it, and leaving it ends access, the creator's too.
--
-- Personal content uses only its creator or a direct email grant.
--
-- Returns null when the caller has no access at all, which is how the list
-- RPCs' visibility predicates and this column stay consistent with each other.
-- ---------------------------------------------------------------------------
-- An organization's item with no Owner left
-- ---------------------------------------------------------------------------
-- A private project or workflow belongs to its creator and to the people it
-- was shared with: the organization's owners have no standing on it of their
-- own. They take it over only once it has no Owner left among the
-- organization's current members -- its creator has left (or their account is
-- gone) and nobody else was made an Owner -- so that a firm never loses a
-- matter, and removing a member never has to wait on them.
--
-- Override rows reference org_members and go with the membership, so any
-- 'owner' override found belongs to a current member.
create or replace function public.project_is_ownerless(
  p_project_id uuid,
  p_project_user_id uuid,
  p_org_id uuid
)
returns boolean
language sql
stable
set search_path = public
as $$
  select p_org_id is not null
    and not exists(select 1 from public.projects where id=p_project_id and archived_at is not null)
    and not exists (
      select 1 from public.org_members creator
      where creator.org_id = p_org_id and creator.user_id = p_project_user_id
    )
    and not exists (
      select 1 from public.project_org_access_overrides o
      where o.project_id = p_project_id and o.role = 'owner'
    );
$$;

create or replace function public.project_access_role(
  p_project_id uuid,
  p_project_user_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when exists(select 1 from public.projects where id=p_project_id and archived_at is not null) then null
    when p_org_id is not null then (
      select case
        when p_project_user_id::text = p_user_id then 'owner'
        -- An organization owner owns what is public, and what has no Owner
        -- left. A private item with an Owner is not theirs unless shared.
        when m.role = 'owner' and (
          (
            select project.visibility from public.projects project
            where project.id = p_project_id
          ) = 'organization'
          or public.project_is_ownerless(
            p_project_id, p_project_user_id, p_org_id
          )
        ) then 'owner'
        when o.role = 'deny' then null
        when o.role in ('owner', 'editor', 'viewer') then o.role
        when (
          select project.visibility from public.projects project
          where project.id = p_project_id
        ) = 'organization' then 'editor'
        else null
      end
      from public.org_members m
      left join public.project_org_access_overrides o
        on o.project_id = p_project_id
       and o.org_id = p_org_id
       and o.user_id = m.user_id
      where m.org_id = p_org_id and m.user_id::text = p_user_id
    )
    when p_project_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.project_access_grants g
      where g.project_id = p_project_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end;
$$;

-- ---------------------------------------------------------------------------
-- How widely an item is shared, as the lists label it
-- ---------------------------------------------------------------------------
--   'organization'  public: every member of its organization
--   'shared'        shared with at least one other person
--   'private'       its creator only
-- A 'deny' is not sharing, so it does not make an item 'shared'.
create or replace function public.project_access_scope(
  p_project_id uuid,
  p_org_id uuid,
  p_visibility text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when p_org_id is not null and p_visibility = 'organization'
      then 'organization'
    when p_org_id is not null and exists (
      select 1 from public.project_org_access_overrides o
      where o.project_id = p_project_id and o.role <> 'deny'
    ) then 'shared'
    when p_org_id is null and exists (
      select 1 from public.project_access_grants g
      where g.project_id = p_project_id
    ) then 'shared'
    else 'private'
  end;
$$;

create table if not exists public.project_subfolders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  -- Nullable + SET NULL: content inside an organization project survives its
  -- author's account deletion (userDataCleanup detaches rather than deletes).
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  parent_folder_id uuid references public.project_subfolders(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_project_subfolders_project
  on public.project_subfolders(project_id);

create table if not exists public.library_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  library_kind text not null default 'file',
  name text not null,
  parent_folder_id uuid references public.library_folders(id) on delete cascade,
  -- The workspace the folder is in: an organization, or null for Personal.
  -- A person's library is per workspace, and private to them in each.
  org_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint library_folders_kind_check
    check (library_kind in ('file', 'template')),
  -- Tied to the membership, as a person's memory for a workspace is:
  -- leaving, being removed and the organization being deleted all take it.
  constraint library_folders_workspace_member_fkey
    foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);

create index if not exists idx_library_folders_org
  on public.library_folders(org_id) where org_id is not null;

create index if not exists idx_library_folders_user_kind
  on public.library_folders(user_id, library_kind);

create index if not exists idx_library_folders_parent
  on public.library_folders(parent_folder_id);

create table if not exists public.documents (
  archived_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete restrict,
  -- Nullable + SET NULL: content inside an organization project survives its
  -- author's account deletion (userDataCleanup detaches rather than deletes).
  user_id uuid references auth.users(id) on delete set null,
  status text not null default 'pending',
  folder_id uuid references public.project_subfolders(id) on delete set null,
  library_kind text not null default 'file',
  library_folder_id uuid references public.library_folders(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint documents_library_kind_check
    check (library_kind in ('file', 'template', 'workflow_asset'))
);

create index if not exists idx_documents_user_project
  on public.documents(user_id, project_id);

create index if not exists idx_documents_project_folder
  on public.documents(project_id, folder_id);

create index if not exists idx_documents_library_kind_folder
  on public.documents(user_id, library_kind, library_folder_id)
  where project_id is null;

create index if not exists idx_documents_org
  on public.documents(org_id);

create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  storage_path text,
  pdf_storage_path text,
  source text not null default 'upload',
  version_number integer,
  filename text,
  file_type text,
  size_bytes integer,
  page_count integer,
  -- PDF pages without a text layer (scanned without OCR); null = not measured.
  textless_page_count integer,
  content_sha256 text,
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint document_versions_source_check
    check (source = any (array[
      'upload'::text,
      'user_upload'::text,
      'assistant_edit'::text,
      'user_accept'::text,
      'user_reject'::text,
      'generated'::text
    ]))
);

create index if not exists document_versions_document_id_idx
  on public.document_versions(document_id, created_at desc);

create index if not exists document_versions_active_document_id_idx
  on public.document_versions(document_id, created_at desc)
  where deleted_at is null;

create index if not exists document_versions_doc_vnum_idx
  on public.document_versions(document_id, version_number);

create table if not exists public.upload_sessions (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null,
  destination jsonb not null,
  expected_file_count integer not null,
  expected_total_bytes bigint not null,
  status text not null default 'pending_upload',
  expires_at timestamptz not null,
  completed_at timestamptz,
  cancelled_at timestamptz,
  error_code text,
  cleaned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  user_email text,
  constraint upload_sessions_purpose_check check (
    purpose in (
      'document_create',
      'document_version_create',
      'document_version_replace',
      'workflow_reference_create',
      'workflow_reference_replace'
    )
  ),
  constraint upload_sessions_destination_object_check
    check (jsonb_typeof(destination) = 'object'),
  constraint upload_sessions_file_count_check
    check (expected_file_count between 1 and 50),
  constraint upload_sessions_total_bytes_check
    check (expected_total_bytes between 1 and 2147483648),
  constraint upload_sessions_status_check check (
    status in (
      'pending_upload',
      'verifying',
      'uploaded',
      'processing',
      'completed',
      'cancelled',
      'expired',
      'error'
    )
  )
);

create or replace function public.capture_upload_session_user_email()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  select email
    into new.user_email
  from auth.users
  where id = new.user_id;
  return new;
end;
$$;

drop trigger if exists capture_upload_session_user_email on public.upload_sessions;
create trigger capture_upload_session_user_email
  before insert on public.upload_sessions
  for each row
  execute function public.capture_upload_session_user_email();

revoke all on function public.capture_upload_session_user_email()
  from public, anon, authenticated;

create index if not exists upload_sessions_user_created_idx
  on public.upload_sessions(user_id, created_at desc);

drop index if exists public.upload_sessions_active_idx;
create index upload_sessions_active_idx
  on public.upload_sessions(user_id, expires_at)
  where status in ('pending_upload', 'verifying', 'uploaded', 'processing');

create table if not exists public.upload_session_files (
  id uuid primary key,
  session_id uuid not null references public.upload_sessions(id) on delete cascade,
  resource_id uuid not null,
  client_id text not null,
  filename text not null,
  target_folder_id uuid,
  file_type text not null,
  content_type text not null,
  expected_size_bytes bigint not null,
  observed_size_bytes bigint,
  staging_storage_path text not null,
  sealed_storage_path text not null,
  etag text,
  status text not null default 'pending_upload',
  error_code text,
  result jsonb,
  -- Set once the worker has written the destination documents row, so a
  -- retry can tell "never created" from "created, then deleted by the user".
  document_created_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint upload_session_files_client_id_check
    check (length(client_id) between 1 and 128),
  constraint upload_session_files_filename_check
    check (length(filename) between 1 and 255),
  constraint upload_session_files_file_type_check
    check (file_type in ('pdf', 'docx', 'doc', 'xlsx', 'xlsm', 'xls', 'pptx', 'ppt')),
  constraint upload_session_files_content_type_check
    check (length(content_type) between 1 and 255),
  constraint upload_session_files_size_check
    check (expected_size_bytes between 1 and 104857600),
  constraint upload_session_files_observed_size_check
    check (observed_size_bytes is null or observed_size_bytes >= 0),
  constraint upload_session_files_status_check
    check (status in ('pending_upload', 'verifying', 'uploaded', 'processing', 'completed', 'error')),
  constraint upload_session_files_session_client_unique unique(session_id, client_id),
  constraint upload_session_files_session_resource_unique unique(session_id, resource_id),
  constraint upload_session_files_staging_path_unique unique(staging_storage_path),
  constraint upload_session_files_sealed_path_unique unique(sealed_storage_path)
);

create index if not exists upload_session_files_session_idx
  on public.upload_session_files(session_id, created_at);

create table if not exists public.upload_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.upload_sessions(id) on delete cascade,
  file_id uuid not null unique references public.upload_session_files(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'queued',
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint upload_processing_jobs_status_check
    check (status in ('queued', 'running', 'completed', 'error')),
  constraint upload_processing_jobs_attempts_check
    check (attempts between 0 and 10)
);

create index if not exists upload_processing_jobs_ready_idx
  on public.upload_processing_jobs(status, available_at, created_at)
  where status = 'queued';

create index if not exists upload_processing_jobs_session_idx
  on public.upload_processing_jobs(session_id, created_at);

create index if not exists upload_processing_jobs_running_user_idx
  on public.upload_processing_jobs(user_id, locked_at)
  where status = 'running';

alter table public.upload_sessions enable row level security;
alter table public.upload_session_files enable row level security;
alter table public.upload_processing_jobs enable row level security;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'document_versions_doc_version_unique'
      and conrelid = 'public.document_versions'::regclass
  ) then
    alter table public.document_versions
      add constraint document_versions_doc_version_unique
      unique (document_id, version_number);
  end if;
end;
$$;

alter table public.documents
  add column if not exists current_version_id uuid
  references public.document_versions(id) on delete set null;

create table if not exists public.document_edits (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  chat_message_id uuid,
  version_id uuid not null references public.document_versions(id) on delete cascade,
  change_id text not null,
  del_w_id text,
  ins_w_id text,
  deleted_text text not null default '',
  inserted_text text not null default '',
  context_before text,
  context_after text,
  status text not null default 'pending'
    check (status = any (array[
      'pending'::text,
      'accepted'::text,
      'rejected'::text
    ])),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists document_edits_document_id_idx
  on public.document_edits(document_id, created_at desc);

create index if not exists document_edits_message_id_idx
  on public.document_edits(chat_message_id);

create index if not exists document_edits_version_id_idx
  on public.document_edits(version_id);

-- ---------------------------------------------------------------------------
-- Workflows
-- ---------------------------------------------------------------------------

create table if not exists public.workflows (
  archived_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  title text not null,
  type text not null,
  prompt_md text,
  columns_config jsonb,
  language text default 'English',
  practice text default 'General Transactions',
  jurisdictions text[] default array['General']::text[],
  org_id uuid references public.organizations(id) on delete restrict,
  -- Same meaning as projects.visibility.
  visibility text not null default 'private'
    constraint workflows_visibility_check
      check (visibility in ('private', 'organization')),
  created_at timestamptz not null default now(),
  constraint workflows_visibility_scope_check
    check (visibility = 'private' or org_id is not null)
);

create index if not exists idx_workflows_user
  on public.workflows(user_id);

create index if not exists idx_workflows_org
  on public.workflows(org_id);

create table if not exists public.hidden_workflows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workflow_id text not null,
  created_at timestamptz not null default now(),
  unique(user_id, workflow_id)
);

create index if not exists idx_hidden_workflows_user
  on public.hidden_workflows(user_id);

create table if not exists public.workflow_shares (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  shared_by_user_id uuid not null references auth.users(id) on delete cascade,
  shared_with_email text not null,
  role text not null default 'viewer'
    check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  constraint workflow_shares_workflow_email_unique
    unique(workflow_id, shared_with_email),
  -- Canonical case, like every sibling grant table (project_access_grants,
  -- chat_access_grants, tabular_review_access_grants, org_invitations).
  -- Without it the unique constraint above treats A@x.com and a@x.com as two
  -- different recipients while the access lookups treat them as one.
  constraint workflow_shares_email_lowercase
    check (shared_with_email = lower(shared_with_email))
);

create index if not exists workflow_shares_workflow_id_idx
  on public.workflow_shares(workflow_id);

create index if not exists workflow_shares_email_idx
  on public.workflow_shares(shared_with_email);

create table if not exists public.workflow_org_access_overrides (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  role text not null constraint workflow_org_access_overrides_role_check
    check (role in ('owner', 'editor', 'viewer', 'deny')),
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workflow_id, user_id),
  foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);

create index if not exists idx_workflow_org_access_overrides_user
  on public.workflow_org_access_overrides(user_id);

alter table public.workflow_org_access_overrides enable row level security;

-- The workflow half of "an organization's item with no Owner left" (see
-- project_is_ownerless above), and the two functions that answer for either
-- kind. They are SQL functions, checked when they are created, so they live
-- here: after the workflow tables they read.
create or replace function public.workflow_is_ownerless(
  p_workflow_id uuid,
  p_workflow_user_id uuid,
  p_org_id uuid
)
returns boolean
language sql
stable
set search_path = public
as $$
  select p_org_id is not null
    and not exists(select 1 from public.workflows where id=p_workflow_id and archived_at is not null)
    and not exists (
      select 1 from public.org_members creator
      where creator.org_id = p_org_id and creator.user_id = p_workflow_user_id
    )
    and not exists (
      select 1 from public.workflow_org_access_overrides o
      where o.workflow_id = p_workflow_id and o.role = 'owner'
    );
$$;

-- The same question for the backend, which holds an id rather than a row.
create or replace function public.org_item_is_ownerless(
  p_kind text,
  p_item_id uuid
)
returns boolean
language sql
stable
set search_path = public
as $$
  select case p_kind
    when 'project' then coalesce((
      select public.project_is_ownerless(p.id, p.user_id, p.org_id)
      from public.projects p where p.id = p_item_id
    ), false)
    when 'workflow' then coalesce((
      select public.workflow_is_ownerless(w.id, w.user_id, w.org_id)
      from public.workflows w where w.id = p_item_id
    ), false)
    else false
  end;
$$;

-- Every private item without an Owner in the given organizations, for the
-- backend's list filters. Normally empty or close to it.
create or replace function public.ownerless_org_item_ids(p_org_ids uuid[])
returns table (kind text, item_id uuid)
language sql
stable
set search_path = public
as $$
  -- project_is_ownerless / workflow_is_ownerless, written as anti-joins so
  -- the planner evaluates them for the whole set at once instead of calling
  -- a function (three subqueries) per private item. Keep the conditions in
  -- step with those functions: not archived, creator no longer a member of
  -- the item's organization, and no 'owner' override.
  select 'project'::text, p.id
  from public.projects p
  where p.org_id = any(p_org_ids)
    and p.visibility <> 'organization'
    and p.archived_at is null
    and not exists (
      select 1 from public.org_members creator
      where creator.org_id = p.org_id and creator.user_id = p.user_id
    )
    and not exists (
      select 1 from public.project_org_access_overrides o
      where o.project_id = p.id and o.role = 'owner'
    )
  union all
  select 'workflow'::text, w.id
  from public.workflows w
  where w.org_id = any(p_org_ids)
    and w.visibility <> 'organization'
    and w.archived_at is null
    and not exists (
      select 1 from public.org_members creator
      where creator.org_id = w.org_id and creator.user_id = w.user_id
    )
    and not exists (
      select 1 from public.workflow_org_access_overrides o
      where o.workflow_id = w.id and o.role = 'owner'
    );
$$;

create or replace function public.workflow_access_role(
  p_workflow_id uuid,
  p_workflow_user_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when exists(select 1 from public.workflows where id=p_workflow_id and archived_at is not null) then null
    when p_org_id is not null then (
      select case
        when p_workflow_user_id::text = p_user_id then 'owner'
        -- As for projects: public, or left without an Owner.
        when m.role = 'owner' and (
          (
            select workflow.visibility from public.workflows workflow
            where workflow.id = p_workflow_id
          ) = 'organization'
          or public.workflow_is_ownerless(
            p_workflow_id, p_workflow_user_id, p_org_id
          )
        ) then 'owner'
        when o.role = 'deny' then null
        when o.role in ('owner', 'editor', 'viewer') then o.role
        when (
          select workflow.visibility from public.workflows workflow
          where workflow.id = p_workflow_id
        ) = 'organization' then 'editor'
        else null
      end
      from public.org_members m
      left join public.workflow_org_access_overrides o
        on o.workflow_id = p_workflow_id
       and o.org_id = p_org_id
       and o.user_id = m.user_id
      where m.org_id = p_org_id and m.user_id::text = p_user_id
    )
    when p_workflow_user_id::text = p_user_id then 'owner'
    else (
      -- BOTH sides lowered. get_workflows_overview lists a share with
      -- lower() on both, so a legacy mixed-case row listed for its recipient
      -- and then 404'd the moment they opened it (and re-sharing produced a
      -- second row rather than updating the first). The 02 migration
      -- normalizes the stored values and adds a lowercase CHECK; this stays
      -- symmetrical with the overview regardless.
      select s.role from public.workflow_shares s
      where s.workflow_id = p_workflow_id
        and coalesce(p_user_email, '') <> ''
        and lower(s.shared_with_email) = lower(p_user_email)
      limit 1
    )
  end;
$$;

create or replace function public.workflow_access_scope(
  p_workflow_id uuid,
  p_org_id uuid,
  p_visibility text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when p_org_id is not null and p_visibility = 'organization'
      then 'organization'
    when p_org_id is not null and exists (
      select 1 from public.workflow_org_access_overrides o
      where o.workflow_id = p_workflow_id and o.role <> 'deny'
    ) then 'shared'
    when p_org_id is null and exists (
      select 1 from public.workflow_shares scope_share
      where scope_share.workflow_id = p_workflow_id
    ) then 'shared'
    else 'private'
  end;
$$;

create table if not exists public.default_workflow_installations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  default_key text not null,
  workflow_id uuid references public.workflows(id) on delete set null,
  installed_at timestamptz not null default now(),
  constraint default_workflow_installations_user_key_unique
    unique(user_id, default_key),
  constraint default_workflow_installations_workflow_unique
    unique(workflow_id)
);

create table if not exists public.quick_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  name text not null,
  prompt text not null default '',
  document_upload boolean not null default false,
  enabled boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  surface text not null default 'app',
  constraint quick_actions_surface_check check (surface in ('app', 'word'))
);

create index if not exists quick_actions_user_order_idx
  on public.quick_actions(user_id, sort_order, created_at);

create index if not exists quick_actions_user_surface_order_idx
  on public.quick_actions(user_id, surface, sort_order, created_at);

create index if not exists quick_actions_workflow_idx
  on public.quick_actions(workflow_id);

-- Workflow metadata is accessed through the backend service role only.
alter table public.default_workflow_installations enable row level security;
alter table public.quick_actions enable row level security;
revoke all on public.default_workflow_installations from public, anon, authenticated;
revoke all on public.quick_actions from public, anon, authenticated;

create table if not exists public.northwrit_workflows (
  id uuid primary key default gen_random_uuid(),
  workflow_key text not null,
  distribution text not null,
  version text,
  title text not null,
  description text,
  type text not null,
  prompt_md text,
  columns_config jsonb,
  contributors jsonb,
  language text,
  practice text,
  jurisdictions text[],
  pack_key text,
  pack_title text,
  pack_description text,
  pack_version text,
  default_sort_order integer,
  quick_action_name text,
  quick_action_prompt text,
  document_upload boolean not null default false,
  word_quick_action boolean not null default false,
  word_quick_action_prompt text,
  source_commit text,
  content_hash text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint northwrit_workflows_key_hash_unique
    unique(workflow_key, content_hash),
  constraint northwrit_workflows_distribution_check
    check(distribution in ('default', 'addon')),
  constraint northwrit_workflows_type_check
    check(type in ('assistant', 'tabular')),
  constraint northwrit_workflows_source_commit_check
    check(source_commit is null or source_commit ~ '^[0-9a-f]{40}$'),
  constraint northwrit_workflows_content_hash_check
    check(content_hash ~ '^[0-9a-f]{64}$')
);

create unique index if not exists northwrit_workflows_active_key_idx
  on public.northwrit_workflows(workflow_key)
  where active;

create index if not exists northwrit_workflows_active_distribution_type_idx
  on public.northwrit_workflows(active, distribution, type, title);

create index if not exists northwrit_workflows_active_pack_idx
  on public.northwrit_workflows(active, pack_key, title);

alter table public.documents
  add column if not exists workflow_id uuid
  references public.workflows(id) on delete cascade;

create index if not exists idx_documents_workflow
  on public.documents(workflow_id, created_at)
  where workflow_id is not null;

create table if not exists public.northwrit_workflow_assets (
  id uuid primary key default gen_random_uuid(),
  northwrit_workflow_id uuid not null
    references public.northwrit_workflows(id) on delete cascade,
  filename text not null,
  file_type text not null,
  storage_path text not null,
  size_bytes integer,
  content_hash text not null,
  created_at timestamptz not null default now(),
  constraint northwrit_workflow_assets_name_unique
    unique(northwrit_workflow_id, filename),
  constraint northwrit_workflow_assets_hash_check
    check(content_hash ~ '^[0-9a-f]{64}$')
);

-- Deprecated rollback-only objects. The unified-catalog backend never reads
-- or writes these tables; they remain for one phased rollout so an older
-- backend can be restored without losing the former add-on catalog.
create table if not exists public.workflow_addons (
  id uuid primary key default gen_random_uuid(),
  addon_key text not null unique,
  pack_key text,
  pack_title text,
  pack_description text,
  pack_version text,
  version text,
  title text not null,
  description text,
  type text not null,
  prompt_md text,
  columns_config jsonb,
  contributors jsonb,
  language text,
  practice text,
  jurisdictions text[],
  content_hash text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workflow_addons_type_check
    check(type in ('assistant', 'tabular'))
);

create index if not exists workflow_addons_active_type_idx
  on public.workflow_addons(active, type, title);

create index if not exists workflow_addons_active_pack_idx
  on public.workflow_addons(active, pack_key, title);

-- Replace the active catalog as one transaction. Content-addressed historical
-- rows remain available for old builtin-* workflow references.
create or replace function public.replace_northwrit_workflows(
  p_source_commit text,
  p_workflows jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  asset_item jsonb;
  asset_items jsonb;
  jurisdiction_values text[];
  workflow_uuid uuid;
begin
  if p_source_commit !~ '^[0-9a-f]{40}$' then
    raise exception 'invalid workflow catalog source commit';
  end if;
  if jsonb_typeof(p_workflows) <> 'array' then
    raise exception 'workflow catalog payload must be an array';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('northwrit_workflows', 0));
  update public.northwrit_workflows set active = false where active;

  for item in select value from jsonb_array_elements(p_workflows)
  loop
    jurisdiction_values := null;
    if jsonb_typeof(item->'jurisdictions') = 'array' then
      select array_agg(value)
        into jurisdiction_values
      from jsonb_array_elements_text(item->'jurisdictions');
    end if;

    insert into public.northwrit_workflows (
      workflow_key, distribution, version, title, description, type,
      prompt_md, columns_config, contributors, language, practice,
      jurisdictions, pack_key, pack_title, pack_description, pack_version,
      default_sort_order, quick_action_name, quick_action_prompt,
      document_upload, word_quick_action, word_quick_action_prompt,
      source_commit, content_hash, active, updated_at
    ) values (
      item->>'workflow_key',
      item->>'distribution',
      nullif(item->>'version', ''),
      item->>'title',
      nullif(item->>'description', ''),
      item->>'type',
      nullif(item->>'prompt_md', ''),
      case when jsonb_typeof(item->'columns_config') = 'array'
        then item->'columns_config' else null end,
      case when jsonb_typeof(item->'contributors') = 'array'
        then item->'contributors' else '[]'::jsonb end,
      nullif(item->>'language', ''),
      nullif(item->>'practice', ''),
      jurisdiction_values,
      nullif(item->>'pack_key', ''),
      nullif(item->>'pack_title', ''),
      nullif(item->>'pack_description', ''),
      nullif(item->>'pack_version', ''),
      nullif(item->>'default_sort_order', '')::integer,
      nullif(item->>'quick_action_name', ''),
      nullif(item->>'quick_action_prompt', ''),
      coalesce((item->>'document_upload')::boolean, false),
      coalesce((item->>'word_quick_action')::boolean, false),
      nullif(item->>'word_quick_action_prompt', ''),
      p_source_commit,
      item->>'content_hash',
      true,
      now()
    )
    on conflict (workflow_key, content_hash) do update set
      distribution = excluded.distribution,
      version = excluded.version,
      title = excluded.title,
      description = excluded.description,
      type = excluded.type,
      prompt_md = excluded.prompt_md,
      columns_config = excluded.columns_config,
      contributors = excluded.contributors,
      language = excluded.language,
      practice = excluded.practice,
      jurisdictions = excluded.jurisdictions,
      pack_key = excluded.pack_key,
      pack_title = excluded.pack_title,
      pack_description = excluded.pack_description,
      pack_version = excluded.pack_version,
      default_sort_order = excluded.default_sort_order,
      quick_action_name = excluded.quick_action_name,
      quick_action_prompt = excluded.quick_action_prompt,
      document_upload = excluded.document_upload,
      word_quick_action = excluded.word_quick_action,
      word_quick_action_prompt = excluded.word_quick_action_prompt,
      source_commit = excluded.source_commit,
      active = true,
      updated_at = now()
    returning id into workflow_uuid;

    delete from public.northwrit_workflow_assets
    where northwrit_workflow_id = workflow_uuid;

    -- reference_files remains a rollout-only alias for catalog payloads
    -- produced immediately before workflow assets were renamed.
    asset_items := coalesce(item->'assets', item->'reference_files');
    if asset_items is not null then
      if jsonb_typeof(asset_items) <> 'array' then
        raise exception 'workflow assets must be an array';
      end if;
      for asset_item in
        select value from jsonb_array_elements(asset_items)
      loop
        insert into public.northwrit_workflow_assets (
          northwrit_workflow_id, filename, file_type, storage_path,
          size_bytes, content_hash
        ) values (
          workflow_uuid,
          asset_item->>'filename',
          asset_item->>'file_type',
          asset_item->>'storage_path',
          nullif(asset_item->>'size_bytes', '')::integer,
          asset_item->>'content_hash'
        );
      end loop;
    end if;
  end loop;
end;
$$;

-- Install each user's editable defaults and Quick Actions atomically. The
-- installation row remains after a default workflow is deleted so it is not
-- silently recreated on a later request.
create or replace function public.install_missing_default_workflows(
  p_user_id text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  catalog_item public.northwrit_workflows%rowtype;
  workflow_uuid uuid;
  installed_count integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id, 0));

  for catalog_item in
    select catalog.*
    from public.northwrit_workflows catalog
    where catalog.active
      and catalog.distribution = 'default'
    order by catalog.default_sort_order nulls last, catalog.workflow_key
  loop
    if exists (
      select 1
      from public.default_workflow_installations installation
      where installation.user_id::text = p_user_id
        and installation.default_key = catalog_item.workflow_key
    ) then
      continue;
    end if;

    insert into public.workflows (
      user_id, title, type, prompt_md, columns_config,
      language, practice, jurisdictions
    ) values (
      p_user_id::uuid,
      catalog_item.title,
      catalog_item.type,
      catalog_item.prompt_md,
      catalog_item.columns_config,
      coalesce(nullif(catalog_item.language, ''), 'English'),
      coalesce(nullif(catalog_item.practice, ''), 'General Transactions'),
      coalesce(catalog_item.jurisdictions, array['General']::text[])
    )
    returning id into workflow_uuid;

    insert into public.default_workflow_installations (
      user_id, default_key, workflow_id
    ) values (
      p_user_id::uuid, catalog_item.workflow_key, workflow_uuid
    );

    if catalog_item.type = 'assistant'
       and catalog_item.quick_action_name is not null then
      insert into public.quick_actions (
        user_id, workflow_id, name, prompt, document_upload,
        enabled, sort_order, surface
      ) values (
        p_user_id::uuid,
        workflow_uuid,
        catalog_item.quick_action_name,
        coalesce(catalog_item.quick_action_prompt, ''),
        catalog_item.document_upload,
        true,
        coalesce(catalog_item.default_sort_order, installed_count),
        'app'
      );

      if catalog_item.word_quick_action then
        insert into public.quick_actions (
          user_id, workflow_id, name, prompt, document_upload,
          enabled, sort_order, surface
        ) values (
          p_user_id::uuid,
          workflow_uuid,
          catalog_item.quick_action_name,
          coalesce(
            catalog_item.word_quick_action_prompt,
            'Execute this workflow on this Word document.'
          ),
          false,
          true,
          coalesce(catalog_item.default_sort_order, installed_count),
          'word'
        );
      end if;
    end if;

    installed_count := installed_count + 1;
  end loop;

  return installed_count;
end;
$$;

-- Deprecated rollback-only overload used by backend releases that predate
-- northwrit_workflows. New code calls the one-argument function above.
create or replace function public.install_missing_default_workflows(
  p_user_id text,
  p_defaults jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  workflow_uuid uuid;
  installed_count integer := 0;
  jurisdiction_values text[];
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id, 0));

  for item in select value from jsonb_array_elements(coalesce(p_defaults, '[]'::jsonb))
  loop
    if nullif(trim(item->>'default_key'), '') is null then
      continue;
    end if;

    if exists (
      select 1
      from public.default_workflow_installations dwi
      where dwi.user_id::text = p_user_id
        and dwi.default_key = item->>'default_key'
    ) then
      continue;
    end if;

    select coalesce(array_agg(value), array['General']::text[])
      into jurisdiction_values
    from jsonb_array_elements_text(
      case
        when jsonb_typeof(item->'jurisdictions') = 'array'
          then item->'jurisdictions'
        else '["General"]'::jsonb
      end
    );

    insert into public.workflows (
      user_id,
      title,
      type,
      prompt_md,
      columns_config,
      language,
      practice,
      jurisdictions
    ) values (
      p_user_id::uuid,
      item->>'title',
      item->>'type',
      nullif(item->>'prompt_md', ''),
      case
        when jsonb_typeof(item->'columns_config') = 'array'
          then item->'columns_config'
        else null
      end,
      coalesce(nullif(item->>'language', ''), 'English'),
      coalesce(nullif(item->>'practice', ''), 'General Transactions'),
      jurisdiction_values
    )
    returning id into workflow_uuid;

    insert into public.default_workflow_installations (
      user_id,
      default_key,
      workflow_id
    ) values (
      p_user_id::uuid,
      item->>'default_key',
      workflow_uuid
    );

    if item->>'type' = 'assistant' then
      insert into public.quick_actions (
        user_id,
        workflow_id,
        name,
        prompt,
        document_upload,
        enabled,
        sort_order,
        surface
      ) values (
        p_user_id::uuid,
        workflow_uuid,
        coalesce(nullif(trim(item->>'quick_action_name'), ''), item->>'title'),
        coalesce(item->>'quick_action_prompt', ''),
        coalesce((item->>'document_upload')::boolean, false),
        true,
        coalesce((item->>'sort_order')::integer, installed_count),
        'app'
      );

      if coalesce((item->>'word_quick_action')::boolean, false) then
        insert into public.quick_actions (
          user_id,
          workflow_id,
          name,
          prompt,
          document_upload,
          enabled,
          sort_order,
          surface
        ) values (
          p_user_id::uuid,
          workflow_uuid,
          coalesce(nullif(trim(item->>'quick_action_name'), ''), item->>'title'),
          coalesce(
            item->>'word_quick_action_prompt',
            'Execute this workflow on this Word document.'
          ),
          false,
          true,
          coalesce((item->>'sort_order')::integer, installed_count),
          'word'
        );
      end if;
    end if;

    installed_count := installed_count + 1;
  end loop;

  return installed_count;
end;
$$;

-- Review queue for user-submitted workflows that may later be published to the
-- open-source workflow repository. The backend writes with the service role.
create table if not exists public.workflow_open_source_submissions (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  submitted_by_user_id uuid not null references auth.users(id) on delete cascade,
  submitter_email text,
  submitter_name text,
  contributor_mode text not null default 'anonymous',
  status text not null default 'pending',
  snapshot jsonb not null,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz,
  review_notes text,
  constraint workflow_open_source_submissions_status_check
    check (status in ('pending', 'approved', 'rejected')),
  constraint workflow_open_source_submissions_contributor_mode_check
    check (contributor_mode in ('named', 'anonymous'))
);

create unique index if not exists idx_workflow_open_source_submissions_pending
  on public.workflow_open_source_submissions(workflow_id, submitted_by_user_id)
  where status = 'pending';

create index if not exists idx_workflow_open_source_submissions_reviewer_queue
  on public.workflow_open_source_submissions(status, submitted_at desc);

create index if not exists idx_workflow_open_source_submissions_submitter
  on public.workflow_open_source_submissions(submitted_by_user_id, submitted_at desc);

alter table public.workflow_open_source_submissions enable row level security;



-- ---------------------------------------------------------------------------
-- Assistant chats
-- ---------------------------------------------------------------------------

create table if not exists public.chats (
  archived_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  -- Nullable + SET NULL: content inside an organization project survives its
  -- author's account deletion (userDataCleanup detaches rather than deletes).
  user_id uuid references auth.users(id) on delete set null,
  title text,
  model text,
  reasoning_level text check (reasoning_level in ('none', 'low', 'medium', 'high', 'xhigh', 'max')),
  -- The organization it belongs to: its project's, or, started on its own,
  -- the workspace its author was in. Null is personal.
  org_id uuid references public.organizations(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_chats_user
  on public.chats(user_id);

create index if not exists chats_user_created_idx
  on public.chats(user_id, created_at desc, id);

create index if not exists chats_updated_at_idx
  on public.chats(updated_at desc, id);

create index if not exists idx_chats_project
  on public.chats(project_id);

create index if not exists idx_chats_org on public.chats(org_id);

create table if not exists public.chat_access_grants (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  email text not null,
  role text not null default 'editor'
    check (role in ('owner', 'editor', 'viewer')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(chat_id, email),
  constraint chat_access_grants_email_lowercase check (email = lower(email))
);

create index if not exists idx_chat_access_grants_email
  on public.chat_access_grants(email);
create index if not exists idx_chat_access_grants_chat
  on public.chat_access_grants(chat_id);

alter table public.chat_access_grants enable row level security;

-- A standalone chat or review that belongs to a team organization is private
-- to its author (standalone_org_access_role):
--
--   * only current members of the organization can reach it at all, its
--     author included: it is the organization's, and stays when they leave;
--   * its author is its Owner;
--   * it can be shared with other members by email, at a role; a grant held
--     by somebody outside the organization counts for nothing;
--   * nobody takes it over. When its author leaves the organization it is
--     deleted with their membership, unless another member holds an Owner
--     grant on it (cleanup_removed_org_member_overrides).
--
-- Whether an id names a team organization. False for null and for a personal
-- organization: those are a person's own, and follow the personal rules.
create or replace function public.org_is_team(p_org_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_org_id and o.kind = 'team'
  );
$$;

-- The role `p_user_id` holds on a standalone chat or review that belongs to
-- a team organization. `p_grant_role` is the caller's direct grant on it, if
-- any.
create or replace function public.standalone_org_access_role(
  p_org_id uuid,
  p_creator_id uuid,
  p_user_id text,
  p_grant_role text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when not exists (
      select 1 from public.org_members m
      where m.org_id = p_org_id and m.user_id::text = p_user_id
    ) then null
    when p_creator_id::text = p_user_id then 'owner'
    else p_grant_role
  end;
$$;

create or replace function public.chat_access_role(
  p_chat_id uuid,
  p_chat_user_id uuid,
  p_project_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when exists(select 1 from public.chats where id=p_chat_id and archived_at is not null) then null
    when p_project_id is not null then (
      select public.project_access_role(
        p.id, p.user_id, p.org_id, p_user_id, p_user_email
      ) from public.projects p where p.id = p_project_id
    )
    when public.org_is_team(p_org_id) then public.standalone_org_access_role(
      p_org_id,
      p_chat_user_id,
      p_user_id,
      (
        select g.role from public.chat_access_grants g
        where g.chat_id = p_chat_id
          and coalesce(p_user_email, '') <> ''
          and g.email = lower(p_user_email)
        limit 1
      )
    )
    when p_chat_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.chat_access_grants g
      where g.chat_id = p_chat_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end;
$$;

-- ---------------------------------------------------------------------------
-- Active workspace filter, shared by every list RPC
-- ---------------------------------------------------------------------------
-- A person may belong to several organizations and also holds personal
-- content (org_id is null). The lists show one workspace at a time:
--
--   null        every workspace the caller can reach (callers that predate
--               workspaces, and pickers that are not scoped yet)
--   'personal'  content with no organization
--   <org uuid>  that organization's content
--
-- This only ever NARROWS a list. Each RPC still decides visibility with its
-- access-role function, so naming an organization the caller does not belong
-- to yields nothing rather than that organization's rows.
--
-- CASE, not OR: it guarantees the uuid cast is only reached for a value that
-- is neither null nor 'personal'. The backend validates the uuid shape first.
create or replace function public.workspace_matches(
  p_workspace text,
  p_org_id uuid
)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case
    when p_workspace is null then true
    when p_workspace = 'personal' then p_org_id is null
    else p_org_id = p_workspace::uuid
  end;
$$;

drop function if exists public.get_chats_overview(text, text, integer, integer, timestamptz, uuid);
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  author_user_id uuid references auth.users(id) on delete set null,
  memory_input_message_id uuid,
  memory_eligible_at timestamptz,
  memory_app_eligible_at timestamptz,
  role text not null,
  content jsonb,
  files jsonb,
  workflow jsonb,
  playbook jsonb,
  citations jsonb,
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_chat_created_id_idx
  on public.chat_messages(chat_id, created_at, id);
create index if not exists chat_messages_author_idx
  on public.chat_messages(author_user_id) where author_user_id is not null;

-- What a subagent did in a chat answer, so the assistant can continue it in a
-- later turn without the subagent redoing its reading. Only the backend reads
-- or writes these rows; they expire after 30 days and go with their chat,
-- answer or account.
create table if not exists public.chat_subagent_runs (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  delegation_id text not null check (length(delegation_id) between 1 and 100),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('completed', 'incomplete', 'needs_input')),
  transcript jsonb not null check (octet_length(transcript::text) <= 400000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  unique (chat_id, delegation_id)
);

create index if not exists chat_subagent_runs_user_expiry
  on public.chat_subagent_runs(user_id, expires_at);
create index if not exists chat_subagent_runs_message
  on public.chat_subagent_runs(message_id);

alter table public.chat_subagent_runs enable row level security;
revoke all on public.chat_subagent_runs from anon, authenticated;
grant all on public.chat_subagent_runs to service_role;

create or replace function public.set_chat_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists chats_set_updated_at on public.chats;
create trigger chats_set_updated_at
before update of title, model, reasoning_level on public.chats
for each row execute function public.set_chat_updated_at();

create or replace function public.touch_chat_from_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.chats
  set updated_at = now()
  where id = new.chat_id;
  return new;
end;
$$;

drop trigger if exists chat_messages_touch_chat on public.chat_messages;
create trigger chat_messages_touch_chat
after insert or update of content, files, workflow, citations
on public.chat_messages
for each row execute function public.touch_chat_from_message();

-- Append continuation events to one durable assistant row. The row lock keeps
-- citations and events from overwriting one another when requests overlap.
create or replace function public.append_chat_assistant_events(
  p_chat_id uuid,
  p_message_id uuid,
  p_author_user_id uuid,
  p_events jsonb,
  p_citations jsonb default '[]'::jsonb
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target public.chat_messages%rowtype;
begin
  if jsonb_typeof(p_events) is distinct from 'array'
     or jsonb_typeof(p_citations) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'invalid_assistant_events';
  end if;

  select * into target
  from public.chat_messages
  where id = p_message_id
    and chat_id = p_chat_id
    and role = 'assistant'
  for update;
  if not found then return 'stale'; end if;
  if target.author_user_id is distinct from p_author_user_id then
    return 'forbidden';
  end if;
  if target.content is not null and jsonb_typeof(target.content) <> 'array' then
    return 'stale';
  end if;
  if target.citations is not null
     and jsonb_typeof(target.citations) <> 'array' then
    return 'stale';
  end if;

  update public.chat_messages
  set content = coalesce(target.content, '[]'::jsonb) || p_events,
      citations = case
        when jsonb_array_length(p_citations) = 0 then target.citations
        else coalesce(target.citations, '[]'::jsonb) || p_citations
      end
  where id = target.id;
  return 'appended';
end;
$$;

-- Record an answer once, against the exact assistant row and ask event that
-- produced it. This is the idempotency boundary for continuation requests.
create or replace function public.append_chat_ask_inputs_response(
  p_chat_id uuid,
  p_message_id uuid,
  p_author_user_id uuid,
  p_ask_event_id text,
  p_response jsonb
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target public.chat_messages%rowtype;
begin
  if coalesce(p_ask_event_id, '') = ''
     or (p_response->>'type') is distinct from 'ask_inputs_response'
     or (p_response->>'ask_event_id') is distinct from p_ask_event_id
     or (p_response->>'assistant_message_id') is distinct from p_message_id::text
     or jsonb_typeof(p_response->'responses') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'invalid_ask_inputs_response';
  end if;

  select * into target
  from public.chat_messages
  where id = p_message_id
    and chat_id = p_chat_id
    and role = 'assistant'
  for update;
  if not found then return 'stale'; end if;
  if target.author_user_id is distinct from p_author_user_id then
    return 'forbidden';
  end if;
  if jsonb_typeof(target.content) <> 'array' then return 'stale'; end if;
  if not exists (
    select 1
    from jsonb_array_elements(target.content) event
    where event->>'type' = 'ask_inputs'
      and event->>'event_id' = p_ask_event_id
  ) then
    return 'stale';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(target.content) event
    where event->>'type' = 'ask_inputs_response'
      and event->>'ask_event_id' = p_ask_event_id
  ) then
    return 'stale';
  end if;

  update public.chat_messages
  set content = target.content || jsonb_build_array(p_response)
  where id = target.id;
  return 'appended';
end;
$$;

-- ---------------------------------------------------------------------------
-- Word add-in chats
-- ---------------------------------------------------------------------------
-- These conversations are document-scoped and deliberately separate from the
-- web assistant's chats/chat_messages history.

create table if not exists public.word_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_document_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, client_document_id)
);

create index if not exists idx_word_documents_user_updated
  on public.word_documents(user_id, updated_at desc);

create table if not exists public.word_chats (
  id uuid primary key default gen_random_uuid(),
  word_document_id uuid not null
    references public.word_documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text,
  model text,
  reasoning_level text check (reasoning_level in ('none', 'low', 'medium', 'high', 'xhigh', 'max')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_word_chats_document_updated
  on public.word_chats(word_document_id, updated_at desc);

create index if not exists idx_word_chats_user
  on public.word_chats(user_id);

create table if not exists public.word_chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.word_chats(id) on delete cascade,
  author_user_id uuid references auth.users(id) on delete set null,
  memory_input_message_id uuid,
  memory_eligible_at timestamptz,
  memory_app_eligible_at timestamptz,
  role text not null check (role in ('user', 'assistant')),
  content jsonb,
  files jsonb,
  workflow jsonb,
  playbook jsonb,
  citations jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_word_chat_messages_chat_created
  on public.word_chat_messages(chat_id, created_at);
create index if not exists word_chat_messages_author_idx
  on public.word_chat_messages(author_user_id) where author_user_id is not null;

create table if not exists public.word_document_edits (
  id uuid primary key default gen_random_uuid(),
  word_chat_message_id uuid not null
    references public.word_chat_messages(id) on delete cascade,
  block_index integer not null check (block_index >= 0),
  original_text text not null check (length(original_text) > 0),
  replacement_text text not null default '',
  formats text[] not null default '{}',
  occurrence text check (occurrence is null or occurrence = 'all'),
  reason text,
  apply_mode text not null
    check (apply_mode in ('direct', 'approval')),
  apply_status text not null default 'proposed'
    check (apply_status in ('proposed', 'applied', 'unmanaged', 'failed')),
  resolution_status text
    check (resolution_status is null or resolution_status in ('accepted', 'rejected')),
  matched_occurrences integer check (matched_occurrences is null or matched_occurrences >= 0),
  applied_occurrences integer check (applied_occurrences is null or applied_occurrences >= 0),
  error_code text,
  error_message text,
  applied_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (word_chat_message_id, block_index),
  constraint word_document_edits_resolution_requires_application
    check (resolution_status is null or apply_status = 'applied')
);

create index if not exists word_document_edits_message_idx
  on public.word_document_edits(word_chat_message_id, block_index);

create index if not exists word_document_edits_unresolved_idx
  on public.word_document_edits(word_chat_message_id)
  where apply_status = 'applied' and resolution_status is null;

alter table public.word_documents enable row level security;
alter table public.word_chats enable row level security;
alter table public.word_chat_messages enable row level security;
alter table public.word_document_edits enable row level security;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'document_edits_chat_message_id_fkey'
      and conrelid = 'public.document_edits'::regclass
  ) then
    alter table public.document_edits
      add constraint document_edits_chat_message_id_fkey
      foreign key (chat_message_id)
      references public.chat_messages(id)
      on delete set null;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tabular reviews
-- ---------------------------------------------------------------------------

create table if not exists public.tabular_reviews (
  archived_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  -- Nullable + SET NULL: content inside an organization project survives its
  -- author's account deletion (userDataCleanup detaches rather than deletes).
  user_id uuid references auth.users(id) on delete set null,
  title text,
  model text,
  columns_config jsonb,
  document_ids jsonb,
  workflow_id uuid references public.workflows(id) on delete set null,
  practice text,
  document_grouping text not null default 'document' check (document_grouping in ('document', 'folder')),
  active_generation_id uuid,
  generation_lease_expires_at timestamptz,
  -- As chats.org_id: its project's organization, or the workspace it was
  -- started in. Null is personal.
  org_id uuid references public.organizations(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tabular_reviews_user
  on public.tabular_reviews(user_id);

create index if not exists idx_tabular_reviews_project
  on public.tabular_reviews(project_id);

create index if not exists idx_tabular_reviews_org
  on public.tabular_reviews(org_id);

create index if not exists tabular_reviews_title_trgm_idx
  on public.tabular_reviews using gin (lower(title) gin_trgm_ops);

create table if not exists public.tabular_review_access_grants (
  id uuid primary key default gen_random_uuid(),
  tabular_review_id uuid not null
    references public.tabular_reviews(id) on delete cascade,
  email text not null,
  role text not null default 'editor'
    check (role in ('owner', 'editor', 'viewer')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(tabular_review_id, email),
  constraint tabular_review_access_grants_email_lowercase
    check (email = lower(email))
);

create index if not exists idx_tabular_review_access_grants_email
  on public.tabular_review_access_grants(email);
create index if not exists idx_tabular_review_access_grants_review
  on public.tabular_review_access_grants(tabular_review_id);

alter table public.tabular_review_access_grants enable row level security;

-- Archive of direct review shares that the organization model has nowhere to
-- put. On main, a tabular review inside a project could ALSO carry its own
-- shared_with list, and access.ts honoured it. In this model a
-- project-contained review inherits access exclusively from its project --
-- validate_direct_access_scope refuses a review-level grant on one -- so the
-- 20260904_02 data migration cannot convert those recipients into grants.
--
-- Promoting them to project viewer grants was considered and REJECTED: a
-- share on one review is not consent to see the whole matter, and silently
-- widening access is a worse failure than losing it. Silently DESTROYING the
-- shares is not acceptable either, so the migration copies the discarded
-- (review, project, email) triples here. An operator can read this table and
-- re-grant access at project level deliberately, per recipient, with the
-- context to judge it. Fresh installs create it empty.
create table if not exists public.tabular_review_legacy_shares (
  id uuid primary key default gen_random_uuid(),
  -- NEITHER id is a foreign key. This is a historical record of who lost
  -- access at upgrade, and it must survive the rows it describes: an ON
  -- DELETE CASCADE to tabular_reviews meant deleting the review -- or the
  -- project, which cascades to its reviews -- destroyed the only record of
  -- the recipients an operator was supposed to re-grant.
  tabular_review_id uuid not null,
  -- The project the review sat in when the share was archived.
  project_id uuid,
  email text not null,
  archived_at timestamptz not null default now(),
  unique(tabular_review_id, email),
  constraint tabular_review_legacy_shares_email_lowercase
    check (email = lower(email))
);

create index if not exists idx_tabular_review_legacy_shares_review
  on public.tabular_review_legacy_shares(tabular_review_id);

alter table public.tabular_review_legacy_shares enable row level security;

create or replace function public.review_access_role(
  p_review_id uuid,
  p_review_user_id uuid,
  p_project_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when exists(select 1 from public.tabular_reviews where id=p_review_id and archived_at is not null) then null
    when p_project_id is not null then (
      select public.project_access_role(
        p.id, p.user_id, p.org_id, p_user_id, p_user_email
      ) from public.projects p where p.id = p_project_id
    )
    when public.org_is_team(p_org_id) then public.standalone_org_access_role(
      p_org_id,
      p_review_user_id,
      p_user_id,
      (
        select g.role from public.tabular_review_access_grants g
        where g.tabular_review_id = p_review_id
          and coalesce(p_user_email, '') <> ''
          and g.email = lower(p_user_email)
        limit 1
      )
    )
    when p_review_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.tabular_review_access_grants g
      where g.tabular_review_id = p_review_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end;
$$;

grant execute on function public.project_access_role(uuid, uuid, uuid, text, text)
  to service_role;
grant execute on function public.chat_access_role(uuid, uuid, uuid, uuid, text, text)
  to service_role;
grant execute on function public.review_access_role(uuid, uuid, uuid, uuid, text, text)
  to service_role;
grant execute on function public.workflow_access_role(uuid, uuid, uuid, text, text)
  to service_role;
revoke all on function public.org_is_team(uuid)
  from public, anon, authenticated;
revoke all on function public.standalone_org_access_role(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.org_is_team(uuid) to service_role;
grant execute on function public.standalone_org_access_role(uuid, uuid, text, text)
  to service_role;
revoke all on function public.project_is_ownerless(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.workflow_is_ownerless(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.org_item_is_ownerless(text, uuid)
  from public, anon, authenticated;
revoke all on function public.ownerless_org_item_ids(uuid[])
  from public, anon, authenticated;
grant execute on function public.project_is_ownerless(uuid, uuid, uuid)
  to service_role;
grant execute on function public.workflow_is_ownerless(uuid, uuid, uuid)
  to service_role;
grant execute on function public.org_item_is_ownerless(text, uuid)
  to service_role;
grant execute on function public.ownerless_org_item_ids(uuid[])
  to service_role;



create table if not exists public.tabular_review_rows (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.tabular_reviews(id) on delete cascade,
  label text not null,
  row_type text not null check (row_type in ('document', 'folder')),
  folder_id uuid references public.project_subfolders(id) on delete set null,
  library_folder_id uuid references public.library_folders(id) on delete set null,
  document_id uuid references public.documents(id) on delete set null,
  sort_index integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_tabular_review_rows_review
  on public.tabular_review_rows(review_id, sort_index);

alter table public.tabular_review_rows enable row level security;

create table if not exists public.tabular_review_row_sources (
  row_id uuid not null references public.tabular_review_rows(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  sort_index integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (row_id, document_id)
);

create index if not exists idx_tabular_review_row_sources_document
  on public.tabular_review_row_sources(document_id);

alter table public.tabular_review_row_sources enable row level security;

create table if not exists public.tabular_cells (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.tabular_reviews(id) on delete cascade,
  row_id uuid not null references public.tabular_review_rows(id) on delete cascade,
  document_id uuid references public.documents(id) on delete cascade,
  column_index integer not null,
  content text,
  citations jsonb,
  status text not null default 'pending',
  generation_id uuid,
  created_at timestamptz not null default now()
);

create or replace function public.begin_tabular_review_generation(
  target_review_id uuid,
  expected_updated_at timestamptz,
  target_generation_id uuid,
  lease_seconds integer default 300
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_review public.tabular_reviews%rowtype;
begin
  select *
    into current_review
    from public.tabular_reviews
   where id = target_review_id
   for update;

  if not found then
    return 'not_found';
  end if;

  if current_review.active_generation_id is not null
     and current_review.generation_lease_expires_at > now() then
    return 'running';
  end if;

  if current_review.updated_at is distinct from expected_updated_at then
    return 'stale';
  end if;

  update public.tabular_reviews
     set updated_at = now(),
         active_generation_id = target_generation_id,
         generation_lease_expires_at = now()
           + make_interval(secs => greatest(60, least(lease_seconds, 3600)))
   where id = target_review_id;

  return 'started';
end;
$$;

create or replace function public.renew_tabular_review_generation(
  target_review_id uuid,
  target_generation_id uuid,
  lease_seconds integer default 300
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.tabular_reviews
     set generation_lease_expires_at = now()
       + make_interval(secs => greatest(60, least(lease_seconds, 3600)))
   where id = target_review_id
     and active_generation_id = target_generation_id
  returning true;
$$;

create or replace function public.finish_tabular_review_generation(
  target_review_id uuid,
  target_generation_id uuid
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.tabular_reviews
     set updated_at = now(),
         active_generation_id = null,
         generation_lease_expires_at = null
   where id = target_review_id
     and active_generation_id = target_generation_id
  returning true;
$$;

create index if not exists idx_tabular_cells_review
  on public.tabular_cells(review_id, document_id, column_index);

create index if not exists idx_tabular_cells_review_row
  on public.tabular_cells(review_id, row_id, column_index);

drop function if exists public.get_tabular_reviews_overview(text, text, text, text, integer, integer, text, text, text);
-- Small, authorized status snapshots for sidebar rows, without document content.
create or replace function public.get_tabular_review_history_status(
  p_user_id text,
  p_user_email text,
  p_review_ids uuid[]
)
returns table (id uuid, is_running boolean, is_complete boolean)
language sql
stable
set search_path = public
as $$
  select tr.id,
    coalesce(tr.active_generation_id is not null and tr.generation_lease_expires_at > now(), false) as is_running,
    not coalesce(tr.active_generation_id is not null and tr.generation_lease_expires_at > now(), false)
      and jsonb_array_length(coalesce(tr.columns_config, '[]'::jsonb)) > 0
      and exists (select 1 from public.tabular_review_rows r where r.review_id = tr.id)
      and not exists (
        select 1
        from public.tabular_review_rows r
        cross join jsonb_array_elements(coalesce(tr.columns_config, '[]'::jsonb)) col
        where r.review_id = tr.id
          and not exists (
            select 1 from public.tabular_cells c
            where c.review_id = tr.id and c.row_id = r.id
              and c.column_index = (col->>'index')::integer
              and c.status = 'done' and c.content is not null
          )
      ) as is_complete
  from public.tabular_reviews tr
  where tr.id = any(p_review_ids)
    and public.review_access_role(
      tr.id, tr.user_id, tr.project_id, tr.org_id, p_user_id, p_user_email
    ) is not null;
$$;

revoke all on function public.get_tabular_review_history_status(text, text, uuid[])
  from public, anon, authenticated;
grant execute on function public.get_tabular_review_history_status(text, text, uuid[])
  to service_role;

drop function if exists public.get_tabular_reviews_overview(text, text, text, text, integer, integer, text, text, text, text);




drop function if exists public.get_tabular_review_ids_overview(text, text, text, text, text, integer, integer);
drop function if exists public.get_tabular_review_ids_overview(text, text, text, text, text, integer, integer, text);


create table if not exists public.tabular_review_chats (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.tabular_reviews(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  title text,
  model text,
  reasoning_level text check (reasoning_level in ('none', 'low', 'medium', 'high', 'xhigh', 'max')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tabular_review_chats_review_idx
  on public.tabular_review_chats(review_id, updated_at desc);

create index if not exists tabular_review_chats_user_idx
  on public.tabular_review_chats(user_id);

create table if not exists public.tabular_review_chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.tabular_review_chats(id) on delete cascade,
  author_user_id uuid references auth.users(id) on delete set null,
  memory_input_message_id uuid,
  memory_eligible_at timestamptz,
  memory_app_eligible_at timestamptz,
  role text not null,
  content jsonb,
  annotations jsonb,
  created_at timestamptz not null default now()
);

create index if not exists tabular_review_chat_messages_chat_idx
  on public.tabular_review_chat_messages(chat_id, created_at);
create index if not exists tabular_review_chat_messages_author_idx
  on public.tabular_review_chat_messages(author_user_id) where author_user_id is not null;

-- ---------------------------------------------------------------------------
-- CourtListener bulk-data indexes
-- ---------------------------------------------------------------------------

create table if not exists public.courtlistener_citation_index (
  id bigint primary key,
  volume text not null,
  reporter text not null,
  page text not null,
  type integer,
  cluster_id bigint not null,
  date_created timestamptz,
  date_modified timestamptz
);

create index if not exists courtlistener_citation_lookup_idx
  on public.courtlistener_citation_index(volume, reporter, page);

create index if not exists courtlistener_citation_cluster_idx
  on public.courtlistener_citation_index(cluster_id);

alter table public.courtlistener_citation_index enable row level security;

create table if not exists public.courtlistener_opinion_cluster_index (
  id bigint primary key,
  case_name text,
  case_name_short text,
  case_name_full text,
  slug text,
  date_filed date,
  citation_count integer,
  precedential_status text,
  filepath_pdf_harvard text,
  filepath_json_harvard text,
  docket_id bigint
);

alter table public.courtlistener_opinion_cluster_index enable row level security;

-- ---------------------------------------------------------------------------
-- Library search and lightweight overview facets
-- ---------------------------------------------------------------------------

create or replace function public.search_library_documents(
  p_user_id text,
  p_library_kind text,
  p_limit integer,
  p_offset integer,
  p_search_term text default null,
  p_file_type text default null,
  p_sort_key text default 'updated',
  p_sort_direction text default 'desc',
  p_workspace text default null
)
returns table (
  id uuid,
  project_id uuid,
  user_id text,
  status text,
  folder_id uuid,
  library_kind text,
  library_folder_id uuid,
  current_version_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  filename text,
  file_type text,
  storage_path text,
  pdf_storage_path text,
  size_bytes integer,
  page_count integer,
  textless_page_count integer,
  active_version_number integer
)
language sql
stable
as $$
  select
    d.id,
    d.project_id,
    d.user_id::text as user_id,
    d.status,
    d.folder_id,
    d.library_kind,
    d.library_folder_id,
    d.current_version_id,
    d.created_at,
    d.updated_at,
    coalesce(nullif(trim(v.filename), ''), 'Untitled document') as filename,
    v.file_type,
    v.storage_path,
    v.pdf_storage_path,
    v.size_bytes,
    v.page_count,
    v.textless_page_count,
    v.version_number as active_version_number
  from public.documents d
  left join public.document_versions v
    on v.id = d.current_version_id
   and v.deleted_at is null
  where d.user_id::text = p_user_id
    and public.workspace_matches(p_workspace, d.org_id)
    and d.project_id is null
    and (
      (p_library_kind = 'file' and coalesce(d.library_kind, 'file') = 'file')
      or d.library_kind = p_library_kind
    )
    and (
      p_search_term is null
      or p_search_term = ''
      or lower(coalesce(v.filename, '')) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
    )
    and (
      p_file_type is null
      or lower(coalesce(v.file_type, '')) = lower(p_file_type)
    )
  order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(v.filename, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(v.filename, '')) else null end desc,
    case when p_sort_key = 'type' and p_sort_direction = 'asc' then lower(coalesce(v.file_type, '')) else null end asc,
    case when p_sort_key = 'type' and p_sort_direction = 'desc' then lower(coalesce(v.file_type, '')) else null end desc,
    case when p_sort_key = 'size' and p_sort_direction = 'asc' then coalesce(v.size_bytes, 0) else null end asc,
    case when p_sort_key = 'size' and p_sort_direction = 'desc' then coalesce(v.size_bytes, 0) else null end desc,
    case when p_sort_key = 'version' and p_sort_direction = 'asc' then coalesce(v.version_number, 0) else null end asc,
    case when p_sort_key = 'version' and p_sort_direction = 'desc' then coalesce(v.version_number, 0) else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then d.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then d.created_at else null end desc,
    case when p_sort_key = 'updated' and p_sort_direction = 'asc' then d.updated_at else null end asc,
    case when p_sort_key = 'updated' and p_sort_direction = 'desc' then d.updated_at else null end desc,
    d.updated_at desc,
    d.id asc
  limit greatest(coalesce(p_limit, 50), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.get_library_filter_options(
  p_user_id text,
  p_library_kind text,
  p_workspace text default null
)
returns table (file_types text[])
language sql
stable
as $$
  select coalesce(
    array_agg(distinct lower(v.file_type) order by lower(v.file_type))
      filter (where nullif(trim(v.file_type), '') is not null),
    array[]::text[]
  ) as file_types
  from public.documents d
  left join public.document_versions v
    on v.id = d.current_version_id
   and v.deleted_at is null
  where d.user_id::text = p_user_id
    and public.workspace_matches(p_workspace, d.org_id)
    and d.project_id is null
    and (
      (p_library_kind = 'file' and coalesce(d.library_kind, 'file') = 'file')
      or d.library_kind = p_library_kind
    );
$$;

drop function if exists public.get_project_filter_options(text, text);


drop function if exists public.get_workflow_filter_options(text, text, text, text);


create index if not exists document_versions_filename_trgm_idx
  on public.document_versions using gin (lower(filename) gin_trgm_ops)
  where deleted_at is null;

-- ---------------------------------------------------------------------------
-- Paginated project/workflow overviews and collection summary helpers
-- ---------------------------------------------------------------------------

-- Server-side pagination for the Projects overview page (/projects) and the
-- Workflows list page (/workflows), added the same day and combined into one
-- migration. Both mirror the pattern already built for Tabular Reviews in
-- 20260726_01_tabular_reviews_pagination.sql /
-- 20260727_01_tabular_review_ids_overview.sql.

-- ============================================================================
-- Projects overview pagination
-- ============================================================================
--   * a trigram index so leading-wildcard search can use an index scan
--   * a new, higher-arity overload of get_projects_overview that adds
--     scope/search/practice/owner filters, server-side sort, and limit/offset
--   * the 2-arg get_projects_overview remains the back-compat path for callers
--     that do not ask for pagination (document-picker directory view and
--     tabular-review project pickers) — see backend/src/routes/projects.ts
--     for the routing logic that decides which overload to call.
--   * a lightweight get_project_ids_overview companion for "select all
--     matching" bulk actions.

create extension if not exists pg_trgm;

create index if not exists projects_name_trgm_idx
  on public.projects using gin (lower(name) gin_trgm_ops);

create index if not exists projects_updated_at_idx
  on public.projects(updated_at desc, id);

drop function if exists public.get_projects_overview(text, text, text, integer, integer, text, text, text, text, text);


-- Lightweight companion for bulk "select all matching" actions — id + owning
-- user only, no count joins. Duplicates visible_projects' predicate rather
-- than delegating to get_projects_overview (same rationale as
-- get_tabular_review_ids_overview: the count CTEs there would be pure waste
-- for a caller that only wants ids). Keep this predicate in sync by hand if
-- visible_projects above ever changes.
--
-- Paginated (not "return everything") because PostgREST enforces its own
-- row cap on every RPC response and truncates silently rather than erroring;
-- backend/src/routes/projects.ts pages through this on the caller's behalf.
drop function if exists public.get_project_ids_overview(text, text, text, text, text, text, integer, integer);


-- ============================================================================
-- Workflows overview pagination
-- ============================================================================
-- Mirrors the Projects pagination above. Catalog workflows live in the shared
-- northwrit_workflows table and have no user-data growth. They are deliberately
-- NOT part of this RPC. This migration only
-- paginates the one part of /workflows with real growth: a user's owned +
-- shared workflows. Every other caller of GET /workflows (the workflow picker
-- modal, the chat slash-menu picker) keeps hitting that exact unpaginated
-- path, since the route only takes the new paginated branch when a
-- pagination-related query param is present.

create index if not exists workflows_title_trgm_idx
  on public.workflows using gin (lower(title) gin_trgm_ops);

create index if not exists workflows_jurisdictions_gin_idx
  on public.workflows using gin (jurisdictions);

-- "owned" and "shared" retain the original source grouping, while "private"
-- and "collaborative" filter by access model. Collaborative includes direct
-- grants and organization access, including resources created by the caller.
-- This RPC never includes system workflows.
drop function if exists public.get_workflows_overview(text, text, text, text, integer, integer, text, text, text, text, text, text);


-- Lightweight companion for bulk "select all matching" actions (owned
-- workflows only — see the route/hook layer; shared workflows are excluded
-- from bulk-delete eligibility since only the owner can delete, and system
-- workflows never need this since all 37 are always already in memory).
-- Duplicates the owned predicate directly rather than delegating to
-- get_workflows_overview, same rationale as get_project_ids_overview: no
-- need for the shared-by-name join when the caller only wants ids.
drop function if exists public.get_workflow_ids_overview(text, text, text, text, text, text, text, text, integer, integer);


-- Lightweight sidebar project feed. The Projects overview RPC intentionally
-- computes file/chat/review counts for table sorting; the sidebar needs none
-- of those aggregates.
drop function if exists public.get_project_summaries(text, text, integer, integer);


-- ID-only Library query for select-all and bulk actions. This mirrors the
-- flat Library search predicate without returning document/version payloads.
create or replace function public.get_library_document_ids(
  p_user_id text,
  p_library_kind text,
  p_search_term text,
  p_file_type text,
  p_limit integer,
  p_offset integer,
  p_workspace text default null
)
returns table (
  id uuid,
  user_id text
)
language sql
stable
as $$
  select d.id, d.user_id::text as user_id
  from public.documents d
  left join public.document_versions v
    on v.id = d.current_version_id
   and v.deleted_at is null
  where d.user_id::text = p_user_id
    and public.workspace_matches(p_workspace, d.org_id)
    and d.project_id is null
    and (
      (p_library_kind = 'file' and coalesce(d.library_kind, 'file') = 'file')
      or d.library_kind = p_library_kind
    )
    and (
      p_search_term is null
      or p_search_term = ''
      or lower(coalesce(v.filename, '')) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
    )
    and (
      p_file_type is null
      or lower(coalesce(v.file_type, '')) = lower(p_file_type)
    )
  order by d.updated_at desc, d.id asc
  limit greatest(coalesce(p_limit, 1000), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

-- Resolve uploaded folder paths against the complete server-side hierarchy.
-- Advisory transaction locks serialize path creation within one project or
-- one user library so two concurrent folder uploads cannot create the same
-- path. Existing top-level folders are reported to the caller before any
-- mutation so the UI can ask whether to delete and replace them or create a
-- suffixed copy. The `reuse` mode is reserved for nested segments after that
-- top-level choice has already been made.

create or replace function public.resolve_project_folder_path(
  target_project_id uuid,
  target_user_id uuid,
  base_folder_id uuid,
  path_segments text[],
  conflict_resolution text default 'error'
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_parent_id uuid := base_folder_id;
  folder_row public.project_subfolders%rowtype;
  resolved_folders jsonb := '[]'::jsonb;
  segment text;
  resolved_name text;
  first_resolved_name text;
  candidate_name text;
  suffix integer;
  segment_index integer;
begin
  if conflict_resolution not in ('error', 'reuse', 'rename') then
    raise exception 'Invalid folder conflict resolution';
  end if;
  if coalesce(array_length(path_segments, 1), 0) = 0
     or array_length(path_segments, 1) > 100 then
    raise exception 'Folder path must contain between 1 and 100 segments';
  end if;
  if base_folder_id is not null and not exists (
    select 1 from public.project_subfolders
    where id = base_folder_id and project_id = target_project_id
  ) then
    raise exception 'Parent folder not found';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('project-folder-path:' || target_project_id::text, 0)
  );

  for segment_index in 1..array_length(path_segments, 1) loop
    segment := btrim(path_segments[segment_index]);
    if segment = '' or length(segment) > 255 then
      raise exception 'Folder names must contain between 1 and 255 characters';
    end if;
    resolved_name := segment;

    select * into folder_row
    from public.project_subfolders
    where project_id = target_project_id
      and parent_folder_id is not distinct from current_parent_id
      and lower(btrim(name)) = lower(segment)
    order by created_at, id
    limit 1;

    if folder_row.id is not null and segment_index = 1 then
      suffix := 2;
      loop
        candidate_name := segment || ' (' || suffix || ')';
        exit when not exists (
          select 1 from public.project_subfolders
          where project_id = target_project_id
            and parent_folder_id is not distinct from current_parent_id
            and lower(btrim(name)) = lower(candidate_name)
        );
        suffix := suffix + 1;
      end loop;

      if conflict_resolution = 'error' then
        return jsonb_build_object(
          'conflict', true,
          'folder_name', folder_row.name,
          'existing_folder_id', folder_row.id,
          'suggested_name', candidate_name
        );
      elsif conflict_resolution = 'rename' then
        folder_row := null;
        resolved_name := candidate_name;
      end if;
    end if;

    if folder_row.id is null then
      insert into public.project_subfolders (
        project_id, user_id, name, parent_folder_id
      ) values (
        target_project_id, target_user_id, resolved_name, current_parent_id
      ) returning * into folder_row;
    end if;

    if segment_index = 1 then
      first_resolved_name := folder_row.name;
    end if;
    current_parent_id := folder_row.id;
    resolved_folders := resolved_folders || jsonb_build_array(to_jsonb(folder_row));
    folder_row := null;
  end loop;

  return jsonb_build_object(
    'conflict', false,
    'folder_id', current_parent_id,
    'resolved_name', first_resolved_name,
    'folders', resolved_folders
  );
end;
$$;

create or replace function public.resolve_library_folder_path(
  target_user_id uuid,
  target_library_kind text,
  base_folder_id uuid,
  path_segments text[],
  conflict_resolution text default 'error',
  target_org_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_parent_id uuid := base_folder_id;
  folder_row public.library_folders%rowtype;
  resolved_folders jsonb := '[]'::jsonb;
  segment text;
  resolved_name text;
  first_resolved_name text;
  candidate_name text;
  suffix integer;
  segment_index integer;
begin
  if target_library_kind not in ('file', 'template') then
    raise exception 'Invalid library kind';
  end if;
  if conflict_resolution not in ('error', 'reuse', 'rename') then
    raise exception 'Invalid folder conflict resolution';
  end if;
  if coalesce(array_length(path_segments, 1), 0) = 0
     or array_length(path_segments, 1) > 100 then
    raise exception 'Folder path must contain between 1 and 100 segments';
  end if;
  if base_folder_id is not null and not exists (
    select 1 from public.library_folders
    where id = base_folder_id
      and user_id = target_user_id
      and library_kind = target_library_kind
      and org_id is not distinct from target_org_id
  ) then
    raise exception 'Parent folder not found';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      'library-folder-path:' || target_user_id::text || ':' || target_library_kind
        || ':' || coalesce(target_org_id::text, 'personal'),
      0
    )
  );

  for segment_index in 1..array_length(path_segments, 1) loop
    segment := btrim(path_segments[segment_index]);
    if segment = '' or length(segment) > 255 then
      raise exception 'Folder names must contain between 1 and 255 characters';
    end if;
    resolved_name := segment;

    select * into folder_row
    from public.library_folders
    where user_id = target_user_id
      and library_kind = target_library_kind
      and org_id is not distinct from target_org_id
      and parent_folder_id is not distinct from current_parent_id
      and lower(btrim(name)) = lower(segment)
    order by created_at, id
    limit 1;

    if folder_row.id is not null and segment_index = 1 then
      suffix := 2;
      loop
        candidate_name := segment || ' (' || suffix || ')';
        exit when not exists (
          select 1 from public.library_folders
          where user_id = target_user_id
            and library_kind = target_library_kind
            and org_id is not distinct from target_org_id
            and parent_folder_id is not distinct from current_parent_id
            and lower(btrim(name)) = lower(candidate_name)
        );
        suffix := suffix + 1;
      end loop;

      if conflict_resolution = 'error' then
        return jsonb_build_object(
          'conflict', true,
          'folder_name', folder_row.name,
          'existing_folder_id', folder_row.id,
          'suggested_name', candidate_name
        );
      elsif conflict_resolution = 'rename' then
        folder_row := null;
        resolved_name := candidate_name;
      end if;
    end if;

    if folder_row.id is null then
      insert into public.library_folders (
        user_id, library_kind, name, parent_folder_id, org_id
      ) values (
        target_user_id, target_library_kind, resolved_name, current_parent_id,
        target_org_id
      ) returning * into folder_row;
    end if;

    if segment_index = 1 then
      first_resolved_name := folder_row.name;
    end if;
    current_parent_id := folder_row.id;
    resolved_folders := resolved_folders || jsonb_build_array(to_jsonb(folder_row));
    folder_row := null;
  end loop;

  return jsonb_build_object(
    'conflict', false,
    'folder_id', current_parent_id,
    'resolved_name', first_resolved_name,
    'folders', resolved_folders
  );
end;
$$;

revoke all on function public.resolve_project_folder_path(uuid, uuid, uuid, text[], text)
  from public, anon, authenticated;
grant execute on function public.resolve_project_folder_path(uuid, uuid, uuid, text[], text)
  to service_role;

revoke all on function public.resolve_library_folder_path(uuid, text, uuid, text[], text, uuid)
  from public, anon, authenticated;
grant execute on function public.resolve_library_folder_path(uuid, text, uuid, text[], text, uuid)
  to service_role;

create or replace function public.create_upload_session(
  target_session_id uuid,
  target_user_id uuid,
  target_purpose text,
  target_destination jsonb,
  target_expires_at timestamptz,
  target_files jsonb,
  target_hourly_session_limit integer default 50
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  manifest_file_count integer;
  manifest_total_bytes bigint;
  recent_session_count integer;
begin
  if jsonb_typeof(target_files) <> 'array' then
    raise exception using errcode = '22023', message = 'invalid_upload_manifest';
  end if;
  -- The API issues a 30-minute expiry. Permit one minute of clock skew between
  -- the application host and Postgres while keeping the issued TTL unchanged.
  if target_expires_at <= now()
     or target_expires_at > now() + interval '31 minutes' then
    raise exception using errcode = '22023', message = 'invalid_upload_session_expiry';
  end if;
  if target_hourly_session_limit not between 1 and 1000000 then
    raise exception using errcode = '22023', message = 'invalid_upload_session_rate_limit';
  end if;

  select count(*), coalesce(sum(file_row.expected_size_bytes), 0)
    into manifest_file_count, manifest_total_bytes
  from jsonb_to_recordset(target_files) as file_row(
    id uuid,
    resource_id uuid,
    client_id text,
    filename text,
    target_folder_id uuid,
    file_type text,
    content_type text,
    expected_size_bytes bigint,
    staging_storage_path text,
    sealed_storage_path text
  );

  if manifest_file_count < 1 or manifest_file_count > 50 then
    raise exception using errcode = '22023', message = 'upload_file_count_limit_exceeded';
  end if;
  if manifest_total_bytes < 1 or manifest_total_bytes > 2147483648 then
    raise exception using errcode = '22023', message = 'upload_total_size_limit_exceeded';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(target_files) as file_row(
      id uuid,
      resource_id uuid,
      client_id text,
      filename text,
      target_folder_id uuid,
      file_type text,
      content_type text,
      expected_size_bytes bigint,
      staging_storage_path text,
      sealed_storage_path text
    )
    where file_row.id is null
       or file_row.resource_id is null
       or length(file_row.client_id) not between 1 and 128
       or length(file_row.filename) not between 1 and 255
       or file_row.file_type not in ('pdf', 'docx', 'doc', 'xlsx', 'xlsm', 'xls', 'pptx', 'ppt')
       or length(file_row.content_type) not between 1 and 255
       or file_row.expected_size_bytes not between 1 and 104857600
       or length(file_row.staging_storage_path) < 1
       or length(file_row.sealed_storage_path) < 1
  ) then
    raise exception using errcode = '22023', message = 'invalid_upload_manifest';
  end if;

  -- Namespace the advisory key: hashtextextended(user_id, 0) with no prefix is
  -- already taken by install_missing_default_workflows, and an un-namespaced
  -- key silently serializes unrelated features against each other (see the
  -- advisory-lock registry comment at the top of schema.sql).
  perform pg_advisory_xact_lock(
    hashtextextended('upload-session:' || target_user_id::text, 0)
  );

  -- Housekeeping runs FIRST, under the user lock: expire stale pending
  -- sessions and error out stale verifying ones before the busy check below.
  -- In the earlier draft these updates sat after the busy check, so the one
  -- branch where a stale session was exactly what blocked the caller
  -- (upload_target_busy) rolled them back and the 409 persisted until the
  -- 60-second background sweep happened to run.
  update public.upload_sessions
  set status = 'expired', updated_at = now()
  where user_id = target_user_id
    and status = 'pending_upload'
    and expires_at <= now();

  update public.upload_sessions
  set status = 'error', updated_at = now()
  where user_id = target_user_id
    and status = 'verifying'
    and updated_at <= now() - interval '5 minutes';

  if target_purpose in (
    'document_version_create',
    'document_version_replace',
    'workflow_reference_replace'
  ) and exists (
    select 1
    from public.upload_sessions
    where user_id = target_user_id
      and purpose = target_purpose
      and (
        (target_purpose = 'document_version_create'
          and destination ->> 'document_id' = target_destination ->> 'document_id')
        or (target_purpose = 'document_version_replace'
          and destination ->> 'document_id' = target_destination ->> 'document_id'
          and destination ->> 'version_id' = target_destination ->> 'version_id')
        or (target_purpose = 'workflow_reference_replace'
          and destination ->> 'workflow_id' = target_destination ->> 'workflow_id'
          and destination ->> 'reference_id' = target_destination ->> 'reference_id')
      )
      and status in ('pending_upload', 'verifying', 'uploaded', 'processing')
  ) then
    raise exception using errcode = 'P0001', message = 'upload_target_busy';
  end if;

  select count(*)
    into recent_session_count
  from public.upload_sessions
  where user_id = target_user_id
    and created_at > now() - interval '1 hour';

  if recent_session_count >= target_hourly_session_limit then
    raise exception using errcode = 'P0001', message = 'upload_session_rate_limit_exceeded';
  end if;

  insert into public.upload_sessions (
    id,
    user_id,
    purpose,
    destination,
    expected_file_count,
    expected_total_bytes,
    expires_at
  ) values (
    target_session_id,
    target_user_id,
    target_purpose,
    target_destination,
    manifest_file_count,
    manifest_total_bytes,
    target_expires_at
  );

  insert into public.upload_session_files (
    id,
    session_id,
    resource_id,
    client_id,
    filename,
    target_folder_id,
    file_type,
    content_type,
    expected_size_bytes,
    staging_storage_path,
    sealed_storage_path
  )
  select
    file_row.id,
    target_session_id,
    file_row.resource_id,
    file_row.client_id,
    file_row.filename,
    file_row.target_folder_id,
    file_row.file_type,
    file_row.content_type,
    file_row.expected_size_bytes,
    file_row.staging_storage_path,
    file_row.sealed_storage_path
  from jsonb_to_recordset(target_files) as file_row(
    id uuid,
    resource_id uuid,
    client_id text,
    filename text,
    target_folder_id uuid,
    file_type text,
    content_type text,
    expected_size_bytes bigint,
    staging_storage_path text,
    sealed_storage_path text
  );
end;
$$;

-- Extend a live session's deadline after per-file progress. Each successful
-- completion proves the client is still working, so the deadline slides
-- (never shrinks), capped at an absolute age so an abandoned-but-polling
-- client cannot keep a session alive forever.
create or replace function public.extend_upload_session_expiry(
  target_session_id uuid,
  target_extension_seconds integer default 1800,
  target_max_session_age_seconds integer default 14400
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if target_extension_seconds not between 60 and 3600
     or target_max_session_age_seconds not between 600 and 86400 then
    raise exception using errcode = '22023', message = 'invalid_upload_session_extension';
  end if;

  update public.upload_sessions
  set expires_at = greatest(
        expires_at,
        least(
          now() + make_interval(secs => target_extension_seconds),
          created_at + make_interval(secs => target_max_session_age_seconds)
        )
      ),
      updated_at = now()
  where id = target_session_id
    and status in ('pending_upload', 'verifying', 'uploaded', 'processing');
end;
$$;

create or replace function public.refresh_upload_session_status(
  target_session_id uuid
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  session_row public.upload_sessions%rowtype;
  pending_file_count integer;
  active_file_count integer;
  completed_file_count integer;
  failed_file_count integer;
  next_status text;
  next_error_code text;
  terminal_at timestamptz;
begin
  select *
    into session_row
  from public.upload_sessions
  where id = target_session_id
  for update;

  if session_row.id is null then
    raise exception using errcode = 'P0002', message = 'upload_session_not_found';
  end if;
  if session_row.status in ('cancelled', 'expired') then
    return session_row.status;
  end if;

  select
    count(*) filter (where status in ('pending_upload', 'verifying')),
    count(*) filter (where status in ('uploaded', 'processing')),
    count(*) filter (where status = 'completed'),
    count(*) filter (where status = 'error')
    into pending_file_count, active_file_count, completed_file_count, failed_file_count
  from public.upload_session_files
  where session_id = target_session_id;

  if pending_file_count > 0 then
    next_status := 'pending_upload';
    next_error_code := null;
    terminal_at := null;
  elsif active_file_count > 0 then
    next_status := 'processing';
    next_error_code := null;
    terminal_at := null;
  elsif completed_file_count > 0 then
    next_status := 'completed';
    next_error_code := case when failed_file_count > 0 then 'partial_failure' else null end;
    terminal_at := now();
  else
    next_status := 'error';
    next_error_code := 'all_uploads_failed';
    terminal_at := now();
  end if;

  -- cleaned_at means "this session's storage objects have been deleted".
  -- A COMPLETED session's objects were already removed by the worker as part
  -- of processing, so stamping it here is truthful. An ERROR session's
  -- objects may still exist (the worker that would have deleted them is
  -- often exactly what died), so cleaned_at must stay null — it is the
  -- object sweeper's cursor, and stamping it here permanently hid errored
  -- sessions from the sweep, orphaning their sealed objects.
  -- The write is also guarded so repeated refreshes of an already-terminal
  -- session do not advance completed_at/updated_at: retention filters on
  -- updated_at, and an unconditional bump let any polling client defer the
  -- retention delete indefinitely.
  update public.upload_sessions
  set status = next_status,
      error_code = next_error_code,
      completed_at = case
        when terminal_at is null then null
        else coalesce(completed_at, terminal_at)
      end,
      cleaned_at = case
        when next_status = 'completed' then coalesce(cleaned_at, terminal_at)
        else cleaned_at
      end,
      updated_at = now()
  where id = target_session_id
    and (status is distinct from next_status
      or error_code is distinct from next_error_code);

  return next_status;
end;
$$;

create or replace function public.queue_upload_session_file_processing(
  target_session_id uuid,
  target_user_id uuid,
  target_file_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  session_row public.upload_sessions%rowtype;
  file_row public.upload_session_files%rowtype;
  processing_job_id uuid;
begin
  -- Plain read: this function only needs to VALIDATE the session status, and
  -- taking FOR UPDATE here created a session->file->job lock order while
  -- claim_upload_processing_job acquires job->file->session — a genuine
  -- deadlock cycle on the documented completion-retry path (reproduced live
  -- during review). Locks below are acquired job-first to match the claim
  -- function's order.
  select *
    into session_row
  from public.upload_sessions
  where id = target_session_id
    and user_id = target_user_id;

  if session_row.id is null then
    raise exception using errcode = 'P0002', message = 'upload_session_not_found';
  end if;
  if session_row.status in ('cancelled', 'expired') then
    raise exception using errcode = 'P0001', message = 'upload_session_not_active';
  end if;

  if not exists (
    select 1
    from public.upload_session_files
    where id = target_file_id
      and session_id = target_session_id
  ) then
    raise exception using errcode = 'P0002', message = 'upload_session_file_not_found';
  end if;

  -- Job first (matches claim_upload_processing_job's lock order). The no-op
  -- conflict update exists only to make RETURNING yield the existing id, so a
  -- repeated completion call is idempotent.
  insert into public.upload_processing_jobs (session_id, file_id, user_id)
  values (target_session_id, target_file_id, target_user_id)
  on conflict (file_id) do update
    set file_id = excluded.file_id
  returning id into processing_job_id;

  -- File second. A failed readiness check raises, which rolls the job upsert
  -- back with the rest of the transaction.
  select *
    into file_row
  from public.upload_session_files
  where id = target_file_id
    and session_id = target_session_id
  for update;

  if file_row.status not in ('uploaded', 'processing', 'completed') then
    raise exception using errcode = 'P0001', message = 'upload_session_file_not_ready';
  end if;

  return processing_job_id;
end;
$$;

create or replace function public.claim_upload_processing_job(
  target_worker_id text,
  target_lease_seconds integer default 600,
  target_max_running_per_user integer default 4
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  candidate_ids uuid[];
  candidate record;
  active_user_jobs integer;
  claimed_job_id uuid;
  claimed_session_id uuid;
  claimed_file_id uuid;
begin
  if length(target_worker_id) not between 1 and 200
     or target_lease_seconds not between 60 and 3600
     or target_max_running_per_user not between 1 and 64 then
    raise exception using errcode = '22023', message = 'invalid_upload_worker_claim';
  end if;

  -- Bound the candidate set BEFORE the per-row fairness work. The lateral
  -- running-count below sits under a sort, so without this cap every ready
  -- job pays a count on every poll of every worker even when nothing is
  -- claimable — one 50-file batch meant 50 lateral counts x 16 workers x 1/s.
  -- 32 candidates is plenty: a worker claims at most one job per poll.
  select array_agg(id)
    into candidate_ids
  from (
    select id
    from public.upload_processing_jobs
    where attempts < 3
      and ((
        status = 'queued'
        and available_at <= now()
      ) or (
        status = 'running'
        and locked_at <= now() - make_interval(secs => target_lease_seconds)
      ))
    order by available_at, created_at
    limit 32
  ) as ready;

  if candidate_ids is null then
    return null;
  end if;

  for candidate in
    select
      job.id,
      job.session_id,
      job.file_id,
      job.user_id,
      active.running_count
    from public.upload_processing_jobs as job
    cross join lateral (
      select count(*)::integer as running_count
      from public.upload_processing_jobs as running_job
      where running_job.user_id = job.user_id
        and running_job.status = 'running'
        and running_job.locked_at >
          now() - make_interval(secs => target_lease_seconds)
    ) as active
    where job.id = any(candidate_ids)
      and job.attempts < 3
      and active.running_count < target_max_running_per_user
      and ((
        job.status = 'queued'
        and job.available_at <= now()
      ) or (
        job.status = 'running'
        and job.locked_at <=
          now() - make_interval(secs => target_lease_seconds)
      ))
    order by active.running_count, job.available_at, job.created_at
    for update of job skip locked
  loop
    -- Serialize the count-and-claim decision for this user across every
    -- backend replica. A hash collision only delays a claim until the next
    -- poll; it cannot let a user exceed the cap.
    if not pg_try_advisory_xact_lock(
      hashtextextended(candidate.user_id::text, 8242026)
    ) then
      continue;
    end if;

    select count(*)::integer
      into active_user_jobs
    from public.upload_processing_jobs
    where user_id = candidate.user_id
      and status = 'running'
      and locked_at > now() - make_interval(secs => target_lease_seconds);

    if active_user_jobs >= target_max_running_per_user then
      continue;
    end if;

    claimed_job_id := candidate.id;
    claimed_session_id := candidate.session_id;
    claimed_file_id := candidate.file_id;
    exit;
  end loop;

  if claimed_job_id is null then
    return null;
  end if;

  update public.upload_processing_jobs
  set status = 'running',
      attempts = attempts + 1,
      locked_at = now(),
      locked_by = target_worker_id,
      error_code = null,
      updated_at = now()
  where id = claimed_job_id;

  update public.upload_session_files
  set status = 'processing', error_code = null, updated_at = now()
  where id = claimed_file_id
    and session_id = claimed_session_id
    and (status = 'uploaded' or (status = 'error' and error_code = 'processing_failed'));

  perform public.refresh_upload_session_status(claimed_session_id);

  return claimed_job_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Direct client grant hardening
-- ---------------------------------------------------------------------------
--
-- The frontend uses Supabase directly only for authentication. Application
-- data access goes through the backend API with the service role after the
-- backend verifies the user's JWT. Do not grant the browser anon/authenticated
-- roles direct table privileges for backend-owned data.

-- Audit history of user actions (queried via the service-role backend only).
-- Defined here — above the service_role grant block — so `grant ... on all
-- tables in schema public` below covers it on a fresh install. Like every other
-- backend-owned table, direct browser roles are revoked and RLS is enabled with
-- no policies (defense in depth; service_role bypasses RLS for the backend path).
create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_email text,
  action text not null,
  status text not null default 'completed',
  title text,
  surface text,
  project_id uuid,
  chat_id uuid,
  document_id uuid,
  review_id uuid,
  model text,
  detail jsonb
);
create index if not exists audit_events_user_created on public.audit_events (user_id, created_at desc);
create index if not exists audit_events_project_created on public.audit_events (project_id, created_at desc);
alter table public.audit_events enable row level security;

-- Continuously saved playbooks, with a content snapshot retained on each review.
create table if not exists public.playbooks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  visibility text not null default 'private',
  name text not null,
  description text not null default '',
  content_json jsonb not null,
  source_filename text,
  source_storage_key text,
  import_model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint playbooks_visibility_check check (visibility in ('private', 'organization') and
    (org_id is not null or visibility = 'private'))
);
create index if not exists idx_playbooks_user_updated on public.playbooks(user_id, updated_at desc);
create index if not exists idx_playbooks_org_updated on public.playbooks(org_id, updated_at desc);
alter table public.playbooks enable row level security;

create table if not exists public.playbook_runs (
  id uuid primary key default gen_random_uuid(),
  playbook_id uuid not null references public.playbooks(id) on delete cascade,
  content_json jsonb not null,
  -- The stored document reviewed, and the version holding its tracked changes.
  document_id uuid references public.documents(id) on delete set null,
  edited_version_id uuid references public.document_versions(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  model text not null,
  document_name text,
  review_mode text not null,
  -- "issues" reported only what needs attention; "full" reviewed every rule.
  review_scope text not null default 'full'
    constraint playbook_runs_review_scope_check check (review_scope in ('full', 'issues')),
  status text not null,
  summary text,
  findings_json jsonb,
  error text,
  started_at timestamptz not null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_playbook_runs_playbook_started
  on public.playbook_runs(playbook_id, started_at desc);
create index if not exists idx_playbook_runs_document on public.playbook_runs(document_id);
create index if not exists idx_playbook_runs_user_started
  on public.playbook_runs(user_id, started_at desc);
alter table public.playbook_runs enable row level security;

create table if not exists public.playbook_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  filename text not null,
  requested_name text,
  model text not null,
  status text not null,
  stage text not null,
  error text,
  playbook_id uuid references public.playbooks(id) on delete set null,
  started_at timestamptz not null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  org_id uuid references public.organizations(id) on delete cascade,
  -- A replacement's target version: the playbook's updated_at when the
  -- import began. The compiled content is saved only over that version.
  target_updated_at timestamptz
);
create index if not exists idx_playbook_imports_user_started
  on public.playbook_imports(user_id, started_at desc);
create index if not exists idx_playbook_imports_user_status
  on public.playbook_imports(user_id, status, started_at desc);
-- Content writes are refused while a replacement of the playbook runs.
create index if not exists idx_playbook_imports_running_playbook
  on public.playbook_imports(playbook_id)
  where status = 'running';
alter table public.playbook_imports enable row level security;

-- Supplementary documents a playbook's rules can refer to: copies the
-- playbook owns. The imported Word file stays on public.playbooks.
create table if not exists public.playbook_sources (
  id uuid primary key default gen_random_uuid(),
  playbook_id uuid not null references public.playbooks(id) on delete cascade,
  filename text not null,
  file_type text not null,
  storage_key text not null,
  size_bytes integer not null,
  extracted_text text not null default '',
  -- Lets a review list each document's length without loading its text.
  text_length integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint playbook_sources_file_type_check check (file_type in ('docx', 'pdf')),
  constraint playbook_sources_size_check check (size_bytes > 0)
);
create index if not exists idx_playbook_sources_playbook_created
  on public.playbook_sources(playbook_id, created_at);
alter table public.playbook_sources enable row level security;

-- Who a playbook is shared with: by email for a personal playbook, by member
-- (including deny) for an organization's.
create table if not exists public.playbook_shares (
  id uuid primary key default gen_random_uuid(),
  playbook_id uuid not null references public.playbooks(id) on delete cascade,
  shared_by_user_id uuid references auth.users(id) on delete set null,
  shared_with_email text not null,
  role text not null default 'viewer'
    check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  constraint playbook_shares_playbook_email_unique
    unique (playbook_id, shared_with_email),
  -- Canonical case, like workflow_shares: the unique constraint and the
  -- access lookup must agree on who a recipient is.
  constraint playbook_shares_email_lowercase
    check (shared_with_email = lower(shared_with_email))
);
create index if not exists idx_playbook_shares_email
  on public.playbook_shares(shared_with_email);

create table if not exists public.playbook_org_access_overrides (
  id uuid primary key default gen_random_uuid(),
  playbook_id uuid not null references public.playbooks(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  role text not null constraint playbook_org_access_overrides_role_check
    check (role in ('owner', 'editor', 'viewer', 'deny')),
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (playbook_id, user_id),
  -- Leaving the organization removes the grant.
  foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);
create index if not exists idx_playbook_org_access_overrides_user
  on public.playbook_org_access_overrides(user_id);
alter table public.playbook_shares enable row level security;
alter table public.playbook_org_access_overrides enable row level security;

-- Durable, Postgres-backed background jobs (the "DB queue"): default-on
-- at-least-once execution for audit trails, account deletion, storage
-- cleanup and export generation — workloads that must be durable in every
-- deployment, using the database every deployment already has. See the
-- 20260829_01_db_jobs migration header for the full design notes.
create table if not exists public.db_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'done', 'failed')),
  attempts integer not null default 0,
  max_attempts integer not null default 5 check (max_attempts >= 1),
  run_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  last_error text,
  dedupe_key text,
  result jsonb,
  created_at timestamptz not null default now()
);
create index if not exists db_jobs_claim_idx
  on public.db_jobs (run_at)
  where status = 'pending';
create index if not exists db_jobs_running_idx
  on public.db_jobs (claimed_at)
  where status = 'running';
create unique index if not exists db_jobs_dedupe_live_idx
  on public.db_jobs (dedupe_key)
  where dedupe_key is not null and status in ('pending', 'running');
create index if not exists db_jobs_finished_idx
  on public.db_jobs (finished_at)
  where status in ('done', 'failed');
alter table public.db_jobs enable row level security;

-- ---------------------------------------------------------------------------
-- Scoped memory files
-- ---------------------------------------------------------------------------
-- One row per memory file holds the Markdown body itself. Saves from the
-- editor and the curator are direct compare-and-swap updates of that row;
-- there is no version history and no separate object to keep in step.
create table if not exists public.memory_files (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('user', 'project')),
  user_id uuid references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  -- For a 'user' file: the organization whose workspace it is the person's
  -- memory for, or null for Personal. A person has one per workspace, each
  -- private to them; a conversation reads and learns only its own
  -- workspace's (memory_source_org_id).
  org_id uuid,
  enabled boolean not null default true,
  epoch bigint not null default 0 check (epoch >= 0),
  -- Monotonic change token for compare-and-swap. Nothing is retained per
  -- value: it exists only to answer "has this row moved since you read it?".
  revision bigint not null default 0 check (revision >= 0),
  learning_cutoff_at timestamptz not null default now(),
  content text not null default '',
  content_sha256 text check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  ),
  size_bytes integer not null default 0
    check (size_bytes >= 0 and size_bytes <= 16384),
  -- The curator job that last applied a write, so a retried job is a no-op.
  last_source_job_id uuid,
  status text not null default 'idle'
    check (status in ('idle', 'scheduled', 'processing', 'failed')),
  last_error_code text,
  last_source text check (
    last_source is null or last_source in ('manual', 'curator', 'wipe', 'settings')
  ),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memory_files_scope_owner_check check (
    (scope = 'user' and user_id is not null and project_id is null)
    or (scope = 'project' and project_id is not null and user_id is null
        and org_id is null)
  ),
  -- Tied to the membership, not just to the organization: leaving, being
  -- removed, and the organization being deleted all take it away.
  constraint memory_files_workspace_member_fkey
    foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);
-- One file per person per workspace. Two partial indexes rather than one
-- over (user_id, org_id): null is Personal, and nulls are distinct.
create unique index if not exists memory_files_user_personal_unique
  on public.memory_files(user_id) where org_id is null;
create unique index if not exists memory_files_user_workspace_unique
  on public.memory_files(user_id, org_id) where org_id is not null;
create index if not exists memory_files_org_idx
  on public.memory_files(org_id) where org_id is not null;
create unique index if not exists memory_files_project_unique
  on public.memory_files(project_id);

create table if not exists public.memory_consolidation_states (
  id uuid primary key default gen_random_uuid(),
  surface text not null check (surface in ('chat', 'word', 'tabular')),
  conversation_id uuid not null,
  actor_user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  generation bigint not null default 0 check (generation >= 0),
  processed_generation bigint not null default 0 check (processed_generation >= 0),
  latest_activity_id uuid,
  conversation_generation bigint not null default 0
    check (conversation_generation >= 0),
  source_epoch bigint not null default 0 check (source_epoch >= 0),
  latest_turn_id uuid,
  latest_terminal_at timestamptz,
  latest_terminal_message_at timestamptz,
  run_after timestamptz,
  status text not null default 'idle'
    check (status in ('idle', 'scheduled', 'processing', 'failed', 'disabled')),
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(surface, conversation_id, actor_user_id)
);
create index if not exists memory_consolidation_states_project_idx
  on public.memory_consolidation_states(project_id) where project_id is not null;

alter table public.memory_consolidation_states
  add column if not exists latest_activity_id uuid,
  add column if not exists conversation_generation bigint not null default 0,
  add column if not exists source_epoch bigint not null default 0,
  add column if not exists latest_terminal_at timestamptz,
  add column if not exists latest_terminal_message_at timestamptz;

alter table public.memory_consolidation_states
  alter column actor_user_id set not null;
alter table public.memory_consolidation_states
  drop constraint if exists memory_consolidation_states_actor_user_id_fkey;
alter table public.memory_consolidation_states
  add constraint memory_consolidation_states_actor_user_id_fkey
  foreign key (actor_user_id) references auth.users(id) on delete cascade;

create table if not exists public.memory_conversation_activity (
  surface text not null check (surface in ('chat', 'word', 'tabular')),
  conversation_id uuid not null,
  generation bigint not null default 0 check (generation >= 0),
  source_epoch bigint not null default 0 check (source_epoch >= 0),
  latest_activity_id uuid,
  latest_turn_id uuid,
  latest_turn_message_at timestamptz,
  latest_turn_completed_at timestamptz,
  latest_turn_actor_user_id uuid references auth.users(id) on delete set null,
  project_id uuid,
  project_curator_actor_user_id uuid references auth.users(id) on delete set null,
  quiet_until timestamptz,
  actor_user_id uuid references auth.users(id) on delete set null,
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key(surface, conversation_id)
);

alter table public.memory_conversation_activity
  add column if not exists source_epoch bigint not null default 0,
  add column if not exists latest_activity_id uuid,
  add column if not exists latest_turn_message_at timestamptz,
  add column if not exists latest_turn_completed_at timestamptz,
  add column if not exists latest_turn_actor_user_id uuid references auth.users(id) on delete set null,
  add column if not exists project_id uuid,
  add column if not exists project_curator_actor_user_id uuid references auth.users(id) on delete set null,
  add column if not exists quiet_until timestamptz,
  add column if not exists deleted_at timestamptz;

alter table public.memory_conversation_activity
  drop column if exists active_turn_id,
  drop column if exists active_until;

alter table public.memory_conversation_activity
  alter column actor_user_id drop not null;
alter table public.memory_conversation_activity
  drop constraint if exists memory_conversation_activity_actor_user_id_fkey;
alter table public.memory_conversation_activity
  add constraint memory_conversation_activity_actor_user_id_fkey
  foreign key (actor_user_id) references auth.users(id) on delete set null;

create table if not exists public.memory_conversation_turn_leases (
  surface text not null check (surface in ('chat', 'word', 'tabular')),
  conversation_id uuid not null,
  activity_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key(surface, conversation_id, activity_id)
);

create index if not exists memory_conversation_turn_leases_expiry_idx
  on public.memory_conversation_turn_leases(expires_at);

create table if not exists public.memory_consolidation_results (
  job_id uuid not null,
  memory_file_id uuid not null references public.memory_files(id) on delete cascade,
  scope text not null check (scope in ('user', 'project')),
  outcome text not null check (
    outcome in ('updated', 'no_change', 'skipped', 'superseded')
  ),
  revision bigint,
  created_at timestamptz not null default now(),
  primary key(job_id, memory_file_id)
);
-- The composite primary key cannot serve the ON DELETE CASCADE lookup from
-- memory_files, and the retention sweep deletes by age.
create index if not exists memory_consolidation_results_file_idx
  on public.memory_consolidation_results(memory_file_id);
create index if not exists memory_consolidation_results_created_idx
  on public.memory_consolidation_results(created_at);
-- User-referencing columns whose parent rows are deleted (account deletion)
-- need an index or the cascade scans every memory table.
create index if not exists memory_files_updated_by_idx
  on public.memory_files(updated_by) where updated_by is not null;
create index if not exists memory_consolidation_states_actor_idx
  on public.memory_consolidation_states(actor_user_id);
create index if not exists memory_conversation_activity_actor_idx
  on public.memory_conversation_activity(actor_user_id)
  where actor_user_id is not null;
create index if not exists memory_conversation_activity_turn_actor_idx
  on public.memory_conversation_activity(latest_turn_actor_user_id)
  where latest_turn_actor_user_id is not null;
create index if not exists memory_conversation_activity_project_actor_idx
  on public.memory_conversation_activity(project_curator_actor_user_id)
  where project_curator_actor_user_id is not null;
create index if not exists memory_conversation_turn_leases_actor_idx
  on public.memory_conversation_turn_leases(actor_user_id);

alter table public.memory_files enable row level security;
alter table public.memory_consolidation_states enable row level security;
alter table public.memory_conversation_activity enable row level security;
alter table public.memory_conversation_turn_leases enable row level security;
alter table public.memory_consolidation_results enable row level security;

-- Existing accounts are opted out during upgrade. Project memory is on by
-- default; project creation writes its explicit setting in the same
-- application transaction so a creator's opt-out remains authoritative.
insert into public.memory_files(scope, user_id, enabled)
select 'user', id, false from auth.users
on conflict do nothing;
insert into public.memory_files(scope, project_id, enabled)
select 'project', id, true from public.projects
on conflict do nothing;

create or replace function public.initialize_new_user_memory()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.memory_files(scope, user_id, enabled)
  values ('user', new.id, true)
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_memory on auth.users;
create trigger on_auth_user_created_memory
  after insert on auth.users
  for each row execute function public.initialize_new_user_memory();

create or replace function public.create_project_with_memory(
  p_user_id uuid,
  p_name text,
  p_cm_number text,
  p_practice text,
  p_org_id uuid,
  p_memory_enabled boolean
)
returns public.projects
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  created public.projects%rowtype;
begin
  insert into public.projects(user_id, name, cm_number, practice, org_id)
  values (p_user_id, p_name, p_cm_number, p_practice, p_org_id)
  returning * into created;
  insert into public.memory_files(scope, project_id, enabled)
  values ('project', created.id, p_memory_enabled);
  return created;
end;
$$;

alter table public.projects
  add column if not exists client_name text,
  add column if not exists jurisdiction text,
  add column if not exists matter_status text;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.projects'::regclass and conname='projects_client_name_length') then
    alter table public.projects add constraint projects_client_name_length check (char_length(client_name) <= 200);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.projects'::regclass and conname='projects_jurisdiction_length') then
    alter table public.projects add constraint projects_jurisdiction_length check (char_length(jurisdiction) <= 100);
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.projects'::regclass and conname='projects_matter_status_check') then
    alter table public.projects add constraint projects_matter_status_check check (matter_status in ('open', 'on_hold', 'closed'));
  end if;
end;
$$;

-- Keep the six-argument function for older clients. The nine-argument overload
-- creates memory and metadata atomically; constraint failure rolls back both.
create or replace function public.create_project_with_memory(
  p_user_id uuid, p_name text, p_cm_number text, p_practice text,
  p_org_id uuid, p_memory_enabled boolean,
  p_client_name text, p_jurisdiction text, p_matter_status text
)
returns public.projects
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  created public.projects%rowtype;
begin
  created := public.create_project_with_memory(
    p_user_id, p_name, p_cm_number, p_practice, p_org_id, p_memory_enabled
  );
  update public.projects
    set client_name=p_client_name, jurisdiction=p_jurisdiction, matter_status=p_matter_status
    where id=created.id returning * into created;
  return created;
end;
$$;
revoke all on function public.create_project_with_memory(uuid,text,text,text,uuid,boolean,text,text,text) from public, anon, authenticated;
grant execute on function public.create_project_with_memory(uuid,text,text,text,uuid,boolean,text,text,text) to service_role;

-- Remove the superseded pre-stream activity API so it cannot be called out of band.
drop function if exists public.invalidate_memory_conversation(
  text, uuid, uuid, uuid, uuid
);

-- Conflicts raise P0001, never 40001: PostgREST treats a serialization
-- failure as retryable and never answers the request, which hung every
-- manual write that lost a compare-and-swap race and every curator job that
-- hit a superseded generation.
create or replace function public.lock_memory_conversation_source(
  p_surface text,
  p_conversation_id uuid,
  p_actor_user_id uuid
)
returns table(locked_project_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  owner_user_id uuid;
  resolved_project_id uuid;
  verified_owner_user_id uuid;
  verified_project_id uuid;
  review_id uuid;
  verified_review_id uuid;
  review_owner_user_id uuid;
  verified_review_owner_user_id uuid;
  word_document_id uuid;
  verified_word_document_id uuid;
begin
  if p_surface = 'chat' then
    select source.user_id, source.project_id
    into owner_user_id, resolved_project_id
    from public.chats source where source.id = p_conversation_id;
    if not found then return; end if;
    perform actor.id from auth.users actor
    where actor.id in (p_actor_user_id, owner_user_id)
    order by actor.id for key share;
    if resolved_project_id is not null then
      perform project.id from public.projects project
      where project.id = resolved_project_id for key share;
      if not found then return; end if;
    end if;
    select source.user_id, source.project_id
    into verified_owner_user_id, verified_project_id
    from public.chats source
    where source.id = p_conversation_id for key share;
    if not found
      or verified_owner_user_id is distinct from owner_user_id
      or verified_project_id is distinct from resolved_project_id
    then
      raise exception using errcode = 'P0001', message = 'memory_source_changed';
    end if;
  elsif p_surface = 'word' then
    select source.user_id, source.word_document_id
    into owner_user_id, word_document_id
    from public.word_chats source where source.id = p_conversation_id;
    if not found then return; end if;
    perform actor.id from auth.users actor
    where actor.id in (p_actor_user_id, owner_user_id)
    order by actor.id for key share;
    perform document.id from public.word_documents document
    where document.id = word_document_id for key share;
    if not found then return; end if;
    select source.user_id, source.word_document_id
    into verified_owner_user_id, verified_word_document_id
    from public.word_chats source
    where source.id = p_conversation_id for key share;
    if not found
      or verified_owner_user_id is distinct from owner_user_id
      or verified_word_document_id is distinct from word_document_id
    then
      raise exception using errcode = 'P0001', message = 'memory_source_changed';
    end if;
    resolved_project_id := null;
  elsif p_surface = 'tabular' then
    select source.user_id, source.review_id, review.user_id, review.project_id
    into owner_user_id, review_id, review_owner_user_id, resolved_project_id
    from public.tabular_review_chats source
    join public.tabular_reviews review on review.id = source.review_id
    where source.id = p_conversation_id;
    if not found then return; end if;
    perform actor.id from auth.users actor
    where actor.id in (p_actor_user_id, owner_user_id, review_owner_user_id)
    order by actor.id for key share;
    if resolved_project_id is not null then
      perform project.id from public.projects project
      where project.id = resolved_project_id for key share;
      if not found then return; end if;
    end if;
    perform review.id from public.tabular_reviews review
    where review.id = review_id for key share;
    if not found then return; end if;
    select source.user_id, source.review_id, review.user_id, review.project_id
    into verified_owner_user_id, verified_review_id,
      verified_review_owner_user_id, verified_project_id
    from public.tabular_review_chats source
    join public.tabular_reviews review on review.id = source.review_id
    where source.id = p_conversation_id for key share of source, review;
    if not found
      or verified_owner_user_id is distinct from owner_user_id
      or verified_review_id is distinct from review_id
      or verified_review_owner_user_id is distinct from review_owner_user_id
      or verified_project_id is distinct from resolved_project_id
    then
      raise exception using errcode = 'P0001', message = 'memory_source_changed';
    end if;
  else
    raise exception using errcode = '22023', message = 'invalid_memory_surface';
  end if;
  return query select resolved_project_id;
end;
$$;

drop function if exists public.begin_memory_conversation_turn(
  text, uuid, uuid, uuid, timestamptz
);
create or replace function public.begin_memory_conversation_turn(
  p_surface text,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_activity_id uuid,
  p_lease_seconds integer,
  p_quiet_seconds integer
)
returns table(conversation_generation bigint, source_epoch bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  activity public.memory_conversation_activity%rowtype;
  lease_until timestamptz;
  minimum_quiet_until timestamptz;
begin
  if p_surface not in ('chat', 'word', 'tabular')
    or p_activity_id is null
    or p_lease_seconds < 60 or p_lease_seconds > 14400
    or p_quiet_seconds < 1 or p_quiet_seconds > 3600
  then
    raise exception using errcode = '22023', message = 'invalid_memory_activity';
  end if;
  lease_until := now() + make_interval(secs => p_lease_seconds);
  minimum_quiet_until := now() + make_interval(secs => p_quiet_seconds);

  -- Every mutation that can race source deletion starts with the canonical
  -- source row. The DELETE trigger therefore either fences this transaction
  -- before it creates scheduler metadata or runs after this transaction ends.
  perform locked.locked_project_id
  from public.lock_memory_conversation_source(
    p_surface, p_conversation_id, p_actor_user_id
  ) locked;
  if not found then
    raise exception using errcode = 'P0001', message = 'memory_conversation_deleted';
  end if;

  insert into public.memory_conversation_activity(
    surface, conversation_id, actor_user_id, quiet_until
  ) values (
    p_surface, p_conversation_id, p_actor_user_id, minimum_quiet_until
  ) on conflict (surface, conversation_id) do nothing;
  select * into activity from public.memory_conversation_activity
  where surface = p_surface and conversation_id = p_conversation_id for update;
  if activity.deleted_at is not null then
    raise exception using errcode = 'P0001', message = 'memory_conversation_deleted';
  end if;

  -- Only garbage is reaped here. An expired lease is already ignored by every
  -- gate, but the successful-turn scheduler proves its activity id by deleting
  -- its own lease row: reaping a row the moment it expired made a turn that
  -- outlived its lease (a long tool loop) silently unlearnable as soon as
  -- anyone else spoke in the conversation.
  delete from public.memory_conversation_turn_leases
  where surface = p_surface and conversation_id = p_conversation_id
    and expires_at <= now() - interval '1 day';
  insert into public.memory_conversation_turn_leases(
    surface, conversation_id, activity_id, actor_user_id, expires_at
  ) values (
    p_surface, p_conversation_id, p_activity_id, p_actor_user_id, lease_until
  ) on conflict (surface, conversation_id, activity_id) do update
    set actor_user_id = excluded.actor_user_id,
        expires_at = greatest(
          public.memory_conversation_turn_leases.expires_at,
          excluded.expires_at
        );

  update public.memory_conversation_activity
  set quiet_until = greatest(
        coalesce(quiet_until, '-infinity'::timestamptz),
        minimum_quiet_until
      ),
      actor_user_id = p_actor_user_id,
      updated_at = now()
  where surface = p_surface and conversation_id = p_conversation_id;

  -- A claimed worker is fenced again during promotion. Pending work is moved
  -- one quiet window: a turn that completes or is released retimes it
  -- itself, so only a crashed stream ever waits this long, and it is retried
  -- until its lease dies.
  update public.db_jobs
  set run_at = greatest(
        run_at,
        least(lease_until, now() + make_interval(secs => p_quiet_seconds))
      )
  where kind = 'memory.consolidate' and status = 'pending'
    and payload->>'surface' = p_surface
    and payload->>'conversationId' = p_conversation_id::text;
  update public.memory_consolidation_states
  set run_after = greatest(
        coalesce(run_after, '-infinity'::timestamptz),
        least(lease_until, now() + make_interval(secs => p_quiet_seconds))
      ),
      updated_at = now()
  where surface = p_surface and conversation_id = p_conversation_id
    and processed_generation < generation;

  return query select activity.generation, activity.source_epoch;
end;
$$;

drop function if exists public.release_memory_conversation_turn(
  text, uuid, uuid, timestamptz
);
create or replace function public.release_memory_conversation_turn(
  p_surface text,
  p_conversation_id uuid,
  p_activity_id uuid,
  p_quiet_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  activity public.memory_conversation_activity%rowtype;
  next_quiet_until timestamptz;
begin
  if p_surface not in ('chat', 'word', 'tabular')
    or p_activity_id is null
    or p_quiet_seconds < 1 or p_quiet_seconds > 3600
  then
    raise exception using errcode = '22023', message = 'invalid_memory_activity';
  end if;
  next_quiet_until := now() + make_interval(secs => p_quiet_seconds);
  select * into activity from public.memory_conversation_activity
  where surface = p_surface and conversation_id = p_conversation_id for update;
  if not found or activity.deleted_at is not null then return false; end if;
  delete from public.memory_conversation_turn_leases
  where surface = p_surface and conversation_id = p_conversation_id
    and activity_id = p_activity_id;
  if not found then return false; end if;

  update public.memory_conversation_activity
  set quiet_until = greatest(
        coalesce(quiet_until, '-infinity'::timestamptz),
        next_quiet_until
      ),
      updated_at = now()
  where surface = p_surface and conversation_id = p_conversation_id;
  -- A released turn is the earliest this conversation can be quiet again.
  -- Pending work moves there in both directions: later when the turn had
  -- interrupted a nearly-due job, earlier when a worker had deferred the job
  -- behind this turn's lease.
  update public.db_jobs
  set run_at = next_quiet_until
  where kind = 'memory.consolidate' and status = 'pending'
    and payload->>'surface' = p_surface
    and payload->>'conversationId' = p_conversation_id::text;
  update public.memory_consolidation_states as pending
  set run_after = greatest(
        coalesce(pending.run_after, '-infinity'::timestamptz),
        next_quiet_until
      ),
      status = case
        when pending.processed_generation < pending.generation
          then 'scheduled'
        else pending.status
      end,
      updated_at = now()
  where pending.surface = p_surface
    and pending.conversation_id = p_conversation_id;
  return true;
end;
$$;

create or replace function public.fence_memory_conversation_delete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  fence_surface text := tg_argv[0];
begin
  if fence_surface not in ('chat', 'word', 'tabular') then
    raise exception using errcode = '22023', message = 'invalid_memory_surface';
  end if;

  -- DELETE already owns the canonical source row. Follow the global
  -- source -> activity -> lease -> state order used by scheduling/promotion.
  update public.memory_conversation_activity
  set source_epoch = source_epoch + 1,
      generation = generation + 1,
      latest_activity_id = null,
      latest_turn_id = null,
      quiet_until = null,
      deleted_at = now(),
      updated_at = now()
  where surface = fence_surface and conversation_id = old.id;
  delete from public.memory_conversation_turn_leases
  where surface = fence_surface and conversation_id = old.id;
  update public.memory_consolidation_states as rearmed
  set generation = rearmed.generation + 1,
      latest_activity_id = null,
      latest_turn_id = null,
      status = 'idle',
      updated_at = now()
  where surface = fence_surface and conversation_id = old.id;
  update public.db_jobs
  set run_at = least(run_at, now())
  where kind = 'memory.consolidate'
    and status = 'pending'
    and payload->>'surface' = fence_surface
    and payload->>'conversationId' = old.id::text;
  delete from public.memory_consolidation_states
  where surface = fence_surface and conversation_id = old.id;
  delete from public.memory_conversation_activity
  where surface = fence_surface and conversation_id = old.id;
  return old;
end;
$$;

drop trigger if exists chats_memory_delete_fence on public.chats;
create trigger chats_memory_delete_fence
before delete on public.chats
for each row execute function public.fence_memory_conversation_delete('chat');
drop trigger if exists word_chats_memory_delete_fence on public.word_chats;
create trigger word_chats_memory_delete_fence
before delete on public.word_chats
for each row execute function public.fence_memory_conversation_delete('word');
drop trigger if exists tabular_review_chats_memory_delete_fence
  on public.tabular_review_chats;
create trigger tabular_review_chats_memory_delete_fence
before delete on public.tabular_review_chats
for each row execute function public.fence_memory_conversation_delete('tabular');

create index if not exists db_jobs_memory_conversation_pending_idx
  on public.db_jobs((payload->>'surface'), (payload->>'conversationId'))
  where kind = 'memory.consolidate' and status = 'pending';
-- refresh_memory_file_status probes live jobs by actor/app epoch and by
-- project/project epoch on every status transition.
create index if not exists db_jobs_memory_app_epoch_idx
  on public.db_jobs((payload->>'actorUserId'), (payload->>'appEpoch'))
  where kind = 'memory.consolidate' and status in ('pending', 'running');
create index if not exists db_jobs_memory_project_epoch_idx
  on public.db_jobs((payload->>'projectId'), (payload->>'projectEpoch'))
  where kind = 'memory.consolidate' and status in ('pending', 'running');

-- Atomic batch claim with built-in stale-running recovery (crash resume).
-- Storage cleanup kinds carry the only durable pointer to objects whose
-- metadata has been wiped. They are retried until successful, including after
-- a worker crash; all other kinds retain the ordinary finite attempt budget.
create or replace function public.claim_db_jobs(
  p_limit integer default 5,
  p_stale_seconds integer default 600
)
returns setof public.db_jobs
language sql
as $$
  with abandoned as (
    update public.db_jobs
       set status = 'failed',
           finished_at = now(),
           last_error = coalesce(
             last_error,
             'abandoned: worker died mid-run and attempts are exhausted'
           )
     where status = 'running'
       and claimed_at < now() - make_interval(secs => p_stale_seconds)
       and attempts >= max_attempts
       and kind <> 'storage.cleanup'
    returning id
  ), candidates as (
    select id
      from public.db_jobs
     where (status = 'pending' and run_at <= now())
        or (status = 'failed'
            and kind = 'storage.cleanup')
        or (status = 'running'
            and claimed_at < now() - make_interval(secs => p_stale_seconds)
            and (
              attempts < max_attempts
              or kind = 'storage.cleanup'
            ))
     order by run_at
     limit p_limit
       for update skip locked
  )
  update public.db_jobs j
     set status = 'running',
         claimed_at = now(),
         finished_at = null,
         attempts = case
           when j.kind = 'storage.cleanup'
             then least(j.attempts::bigint + 1, 2147483647)::integer
           else j.attempts + 1
         end,
         max_attempts = case
           when j.kind = 'storage.cleanup'
             then 2147483647
           else j.max_attempts
         end,
         dedupe_key = case
           when j.status = 'failed'
             and j.kind = 'storage.cleanup'
             then null
           else j.dedupe_key
         end
    from candidates c
   where j.id = c.id
  returning j.*;
$$;

-- Claim ONE job by id — the Redis-delivery path (transactional-outbox
-- pattern). When Redis is configured, enqueue also adds a BullMQ "delivery"
-- job carrying this row's id so pickup is instant; the worker still claims
-- through Postgres via this function, so a duplicate delivery (BullMQ retry,
-- poller backstop racing the delivery) can never double-run the job: the
-- second claimer matches zero rows. Same stale-running recovery as the batch
-- claim, including its attempt budget: a job that kills its worker must not be
-- redelivered forever. Terminally failing a spent stale row is left to the
-- batch claim above, which every deployment runs (as the delivery mechanism
-- without Redis, as the lost-delivery backstop with it).
create or replace function public.claim_db_job(
  p_id uuid,
  p_stale_seconds integer default 600
)
returns setof public.db_jobs
language sql
as $$
  update public.db_jobs j
     set status = 'running',
         claimed_at = now(),
         finished_at = null,
         attempts = case
           when j.kind = 'storage.cleanup'
             then least(j.attempts::bigint + 1, 2147483647)::integer
           else j.attempts + 1
         end,
         max_attempts = case
           when j.kind = 'storage.cleanup'
             then 2147483647
           else j.max_attempts
         end,
         dedupe_key = case
           when j.status = 'failed'
             and j.kind = 'storage.cleanup'
             then null
           else j.dedupe_key
         end
   where j.id = p_id
     and ((j.status = 'pending' and j.run_at <= now())
       or (j.status = 'failed'
           and j.kind = 'storage.cleanup')
       or (j.status = 'running'
           and j.claimed_at < now() - make_interval(secs => p_stale_seconds)
           and (
             j.attempts < j.max_attempts
             or j.kind = 'storage.cleanup'
           )))
  returning j.*;
$$;

create index if not exists db_jobs_failed_cleanup_run_at_idx
  on public.db_jobs(run_at)
  where status = 'failed'
    and kind = 'storage.cleanup';

-- Cancellation for dedupe-keyed jobs (clear-cells in Postgres-driver mode):
-- pending jobs are deleted outright; running jobs get a persisted
-- `canceled: true` stamped into their payload, which handlers check on each
-- (re)claim — mirroring the BullMQ Job#updateData cancellation path.
create or replace function public.cancel_db_jobs(p_dedupe_keys text[])
returns integer
language sql
as $$
  with deleted as (
    delete from public.db_jobs
     where dedupe_key = any(p_dedupe_keys)
       and status = 'pending'
    returning 1
  ), marked as (
    update public.db_jobs
       set payload = payload || jsonb_build_object('canceled', true)
     where dedupe_key = any(p_dedupe_keys)
       and status = 'running'
    returning 1
  )
  select coalesce((select count(*) from deleted), 0)::integer
       + coalesce((select count(*) from marked), 0)::integer;
$$;

-- The workspace a conversation's own-memory belongs to: the team
-- organization of a chat started on its own there, otherwise null —
-- Personal. A chat in a project, a Word chat and a tabular review chat are
-- never a workspace's: what they may learn is decided by
-- memory_source_allows_app_memory.
create or replace function public.memory_source_org_id(
  p_surface text,
  p_conversation_id uuid
)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when p_surface = 'chat' then (
    select chat.org_id
    from public.chats chat
    where chat.id = p_conversation_id
      and chat.project_id is null
      and public.org_is_team(chat.org_id)
  ) end;
$$;

-- A person's memory file for one workspace, created if it is not there.
-- Returns nothing for an organization they do not belong to.
--
-- A new workspace memory starts as the person left their Personal one:
-- somebody who turned memory off has not asked for it back because they
-- opened a chat in their firm.
create or replace function public.ensure_user_memory_file(
  p_user_id uuid,
  p_org_id uuid
)
returns setof public.memory_files
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_org_id is not null and not exists (
    select 1 from public.org_members member
    where member.org_id = p_org_id and member.user_id = p_user_id
  ) then
    return;
  end if;
  if not exists (
    select 1 from public.memory_files file
    where file.scope = 'user'
      and file.user_id = p_user_id
      and file.org_id is not distinct from p_org_id
  ) then
    insert into public.memory_files(scope, user_id, org_id, enabled)
    values (
      'user',
      p_user_id,
      p_org_id,
      coalesce((
        select personal.enabled from public.memory_files personal
        where personal.scope = 'user'
          and personal.user_id = p_user_id
          and personal.org_id is null
      ), true)
    )
    on conflict do nothing;
  end if;
  return query
    select file.* from public.memory_files file
    where file.scope = 'user'
      and file.user_id = p_user_id
      and file.org_id is not distinct from p_org_id;
end;
$$;

create or replace function public.memory_project_is_private(
  p_project_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.projects project
    where project.id = p_project_id
      and project.org_id is null
      and not exists (
        select 1
        from public.project_access_grants grant_row
        where grant_row.project_id = project.id
      )
  );
$$;

create or replace function public.memory_source_allows_app_memory(
  p_surface text,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_project_id uuid
)
returns boolean
language sql
-- Re-read grants after the caller's project-row lock wait. A stable function
-- could retain the statement's older snapshot while a concurrent share wins.
volatile
security definer
set search_path = public, pg_temp
as $$
  -- App memory is private to one user, so it may only learn from a
  -- conversation nobody else can read. That is a property of the
  -- conversation itself (its owner, organization, and direct grants) and,
  -- when it lives in a project, of the project too. The read path in the
  -- routes applies the same three tests before showing app memory.
  --
  -- A chat started on its own in a team organization's workspace is private
  -- to its author too, and learns into that author's memory FOR THAT
  -- WORKSPACE (memory_source_org_id says which). A chat in an organization's
  -- project is the project's, and never learns into anybody's own memory.
  select case
    when p_surface = 'word' then p_project_id is null
    when p_surface = 'chat' then
      exists (
        select 1
        from public.chats chat
        where chat.id = p_conversation_id
          and chat.user_id = p_actor_user_id
          and (
            not public.org_is_team(chat.org_id)
            or (
              chat.project_id is null
              and exists (
                select 1 from public.org_members member
                where member.org_id = chat.org_id
                  and member.user_id = p_actor_user_id
              )
            )
          )
          and not exists (
            select 1
            from public.chat_access_grants grant_row
            where grant_row.chat_id = chat.id
          )
      )
      and (
        p_project_id is null
        or public.memory_project_is_private(p_project_id)
      )
    when p_surface = 'tabular' then
      p_project_id is not null
      and exists (
        select 1
        from public.tabular_review_chats chat
        join public.tabular_reviews review on review.id = chat.review_id
        where chat.id = p_conversation_id
          and review.user_id = p_actor_user_id
          and review.org_id is null
          and not exists (
            select 1
            from public.tabular_review_access_grants grant_row
            where grant_row.tabular_review_id = review.id
          )
      )
      and public.memory_project_is_private(p_project_id)
    else false
  end;
$$;

drop function if exists public.write_memory_file(
  uuid, bigint, bigint, text, text, integer, text, uuid, text, uuid, uuid, uuid, bigint, bigint, bigint
);
create or replace function public.write_memory_file(
  p_memory_file_id uuid,
  p_expected_revision bigint,
  p_expected_epoch bigint,
  p_content text,
  p_content_sha256 text,
  p_size_bytes integer,
  p_source text,
  p_updated_by uuid default null,
  p_source_surface text default null,
  p_source_chat_id uuid default null,
  p_source_job_id uuid default null,
  p_consolidation_state_id uuid default null,
  p_consolidation_generation bigint default null,
  p_conversation_generation bigint default null,
  p_source_epoch bigint default null
)
returns table(applied boolean, new_revision bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target public.memory_files%rowtype;
  consolidation public.memory_consolidation_states%rowtype;
  activity public.memory_conversation_activity%rowtype;
begin
  if p_source not in ('manual', 'curator') then
    raise exception using errcode = '22023', message = 'invalid_memory_source';
  end if;
  if p_size_bytes < 0 or p_size_bytes > 16384 then
    raise exception using errcode = '22023', message = 'memory_content_too_large';
  end if;
  -- Match canonical DELETE's source -> scheduler-state lock order. Holding
  -- this key-share lock through the write makes deletion and learning
  -- serialize without a check/write gap.
  if p_source = 'curator' then
    if p_consolidation_state_id is null
      or p_consolidation_generation is null
      or p_conversation_generation is null
      or p_source_surface is null
      or p_source_chat_id is null
      or p_source_epoch is null
    then
      raise exception using errcode = '22023', message = 'memory_curator_fence_required';
    end if;
    perform locked.locked_project_id
    from public.lock_memory_conversation_source(
      p_source_surface, p_source_chat_id, p_updated_by
    ) locked;
    if not found then
      raise exception using errcode = 'P0001', message = 'memory_job_superseded';
    end if;
    select * into activity from public.memory_conversation_activity
    where surface = p_source_surface and conversation_id = p_source_chat_id
    for update;
    if not found
      or activity.deleted_at is not null
      or activity.source_epoch <> p_source_epoch
      or activity.generation <> p_conversation_generation
    then
      raise exception using errcode = 'P0001', message = 'memory_job_superseded';
    end if;
    if activity.quiet_until is null
      or activity.quiet_until > now()
      or exists (
        select 1 from public.memory_conversation_turn_leases lease
        where lease.surface = p_source_surface
          and lease.conversation_id = p_source_chat_id
          and lease.expires_at > now()
      )
    then
      raise exception using errcode = '55000', message = 'memory_conversation_not_quiet';
    end if;
    select * into consolidation from public.memory_consolidation_states
    where id = p_consolidation_state_id for update;
    if not found
      or consolidation.generation <> p_consolidation_generation
      or consolidation.conversation_generation <> p_conversation_generation
      or consolidation.surface <> p_source_surface
      or consolidation.conversation_id <> p_source_chat_id
      or consolidation.source_epoch <> p_source_epoch
      or consolidation.actor_user_id is distinct from p_updated_by
    then
      raise exception using errcode = 'P0001', message = 'memory_job_superseded';
    end if;
  end if;

  select * into target from public.memory_files
  where id = p_memory_file_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'memory_file_not_found';
  end if;

  -- A curator job that is retried after its transaction already committed
  -- must not apply the same replacement twice.
  if p_source_job_id is not null
    and target.last_source_job_id = p_source_job_id
  then
    return query select false, target.revision;
    return;
  end if;

  if p_source = 'curator' then
    if (target.scope = 'user' and target.user_id <> consolidation.actor_user_id)
      or (target.scope = 'project' and target.project_id is distinct from consolidation.project_id)
    then
      raise exception using errcode = 'P0001', message = 'memory_job_superseded';
    end if;
    if target.scope = 'user'
      and not public.memory_source_allows_app_memory(
        p_source_surface, p_source_chat_id, p_updated_by, activity.project_id
      )
    then
      raise exception using errcode = 'P0001', message = 'memory_scope_ineligible';
    end if;
    -- A conversation learns only into the memory of the workspace it is in:
    -- never an organization's chat into Personal, nor the other way round.
    if target.scope = 'user'
      and target.org_id is distinct from
        public.memory_source_org_id(p_source_surface, p_source_chat_id)
    then
      raise exception using errcode = 'P0001', message = 'memory_scope_ineligible';
    end if;
  end if;

  if not target.enabled then
    raise exception using errcode = 'P0001', message = 'memory_disabled';
  end if;
  if target.epoch <> p_expected_epoch then
    raise exception using errcode = 'P0001', message = 'memory_epoch_conflict';
  end if;
  if target.revision <> p_expected_revision then
    raise exception using errcode = 'P0001', message = 'memory_revision_conflict';
  end if;

  -- An unchanged body is not a write: it would burn a revision and, for the
  -- curator, look like new learning in the audit trail. The job receipt is
  -- still stamped so a retried job is recognised above and applied once.
  if target.content_sha256 is not distinct from p_content_sha256 then
    if p_source_job_id is not null then
      update public.memory_files
      set last_source_job_id = p_source_job_id
      where id = p_memory_file_id;
      insert into public.memory_consolidation_results(
        job_id, memory_file_id, scope, outcome, revision
      ) values (
        p_source_job_id, target.id, target.scope, 'no_change', target.revision
      ) on conflict (job_id, memory_file_id) do update
        set outcome = excluded.outcome,
            revision = excluded.revision,
            created_at = now();
    end if;
    return query select false, target.revision;
    return;
  end if;

  update public.memory_files
  set content = p_content,
      content_sha256 = p_content_sha256,
      size_bytes = p_size_bytes,
      revision = target.revision + 1,
      status = case
        when p_source = 'manual' and target.status = 'failed' then 'idle'
        else target.status
      end,
      last_error_code = null,
      last_source = p_source,
      last_source_job_id = p_source_job_id,
      updated_by = p_updated_by,
      updated_at = now()
  where id = p_memory_file_id;

  if p_source_job_id is not null then
    insert into public.memory_consolidation_results(
      job_id, memory_file_id, scope, outcome, revision
    ) values (
      p_source_job_id, target.id, target.scope, 'updated', target.revision + 1
    ) on conflict (job_id, memory_file_id) do update
      set outcome = excluded.outcome,
          revision = excluded.revision,
          created_at = now();
  end if;

  return query select true, target.revision + 1;
end;
$$;

drop function if exists public.wipe_memory_file(uuid, boolean);
drop function if exists public.wipe_memory_file(uuid, boolean, uuid, text);
drop function if exists public.wipe_memory_file(uuid, boolean, uuid, text, boolean);
drop function if exists public.wipe_memory_file(
  uuid, boolean, uuid, text, boolean
);

create or replace function public.wipe_memory_file(
  p_memory_file_id uuid,
  p_enabled boolean,
  p_updated_by uuid default null,
  p_source text default 'wipe'
)
returns table(
  new_epoch bigint,
  new_revision bigint,
  effective_enabled boolean,
  mutation_at timestamptz,
  mutation_by uuid
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target public.memory_files%rowtype;
  changed_at timestamptz := now();
begin
  if p_source not in ('wipe', 'settings') then
    raise exception using errcode = '22023', message = 'invalid_memory_source';
  end if;
  select * into target from public.memory_files
  where id = p_memory_file_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'memory_file_not_found';
  end if;

  -- The body lives on this row, so erasure is the same UPDATE that fences
  -- in-flight curator work: the epoch bump supersedes any job that read the
  -- old content, and the revision bump invalidates loaded editor drafts.
  update public.memory_files
  set enabled = coalesce(p_enabled, target.enabled),
      epoch = target.epoch + 1,
      revision = target.revision + 1,
      learning_cutoff_at = changed_at,
      content = '',
      content_sha256 = null,
      size_bytes = 0,
      status = 'idle',
      last_error_code = null,
      last_source = p_source,
      last_source_job_id = null,
      updated_by = p_updated_by,
      updated_at = changed_at
  where id = target.id;

  return query select
    target.epoch + 1,
    target.revision + 1,
    coalesce(p_enabled, target.enabled),
    changed_at,
    p_updated_by;
end;
$$;

-- Migration date: 2026-11-01
-- Batch form of wipe_memory_file for erasure loops (account and
-- organization deletion), one round trip instead of one per file. Each id
-- is wiped by wipe_memory_file itself, so locking, epoch/revision fencing,
-- validation and errors are identical; ids are taken once each, in id
-- order, so concurrent batches lock rows in the same order. The whole batch
-- is one transaction: a missing id (memory_file_not_found, P0002) or an
-- invalid source (22023) rolls back every wipe in it.
create or replace function public.wipe_memory_files(
  p_ids uuid[],
  p_enabled boolean,
  p_updated_by uuid default null,
  p_source text default 'wipe'
)
returns table(
  memory_file_id uuid,
  new_epoch bigint,
  new_revision bigint,
  effective_enabled boolean,
  mutation_at timestamptz,
  mutation_by uuid
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  file_id uuid;
begin
  if p_source is null or p_source not in ('wipe', 'settings') then
    raise exception using errcode = '22023', message = 'invalid_memory_source';
  end if;
  for file_id in
    select distinct requested.id from unnest(coalesce(p_ids, '{}'::uuid[])) requested(id)
    order by requested.id
  loop
    return query
      select file_id, wiped.new_epoch, wiped.new_revision, wiped.effective_enabled,
        wiped.mutation_at, wiped.mutation_by
      from public.wipe_memory_file(file_id, p_enabled, p_updated_by, p_source) wiped;
  end loop;
end;
$$;
revoke all on function public.wipe_memory_files(uuid[], boolean, uuid, text)
  from public, anon, authenticated;
grant execute on function public.wipe_memory_files(uuid[], boolean, uuid, text)
  to service_role;

-- Settings' "Delete all memory" clears one workspace. With p_org_id null that
-- is Personal: the person's Personal memory and the memories of the private
-- projects they created, all-or-nothing, excluding every organization project
-- and every personal project with a direct grant. With an organization it is
-- only the person's own memory there; the organization's project memories
-- are its own, cleared from its Privacy & Data settings.
drop function if exists public.delete_user_private_memories(uuid);
create or replace function public.delete_user_private_memories(
  p_user_id uuid,
  p_org_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target record;
  deleted_projects integer := 0;
begin
  if p_org_id is not null then
    -- One file per person per workspace; none for a non-member, since the
    -- file is tied to the membership.
    for target in
      select file.id
      from public.memory_files file
      where file.scope = 'user'
        and file.user_id = p_user_id
        and file.org_id = p_org_id
    loop
      perform public.wipe_memory_file(target.id, null, p_user_id, 'wipe');
    end loop;
    return 0;
  end if;

  -- Lock the caller's own private projects rather than the whole table.
  -- FOR UPDATE on a project row blocks both a move into an organization (an
  -- UPDATE of that row) and a new access grant (the grant's foreign key takes
  -- KEY SHARE on the project, which FOR UPDATE excludes), so eligibility
  -- cannot change between this check and the wipe. A table-level SHARE lock
  -- did the same job by stalling every project write in the system for as
  -- long as this user's files took to wipe.
  perform project.id from public.projects project
  where project.user_id = p_user_id and project.org_id is null
  order by project.id
  for update;

  insert into public.memory_files(scope, user_id, enabled)
  values ('user', p_user_id, true)
  on conflict do nothing;

  for target in
    select eligible.id, eligible.scope
    from (
      -- The person's Personal memory. Their memory in each organization is
      -- that workspace's, deleted from it.
      select file.id, file.scope
      from public.memory_files file
      where file.scope = 'user'
        and file.user_id = p_user_id
        and file.org_id is null
      union all
      select file.id, file.scope
      from public.memory_files file
      join public.projects project on project.id = file.project_id
      where file.scope = 'project'
        and project.user_id = p_user_id
        and project.org_id is null
        and not exists (
          select 1 from public.project_access_grants grant_row
          where grant_row.project_id = project.id
        )
    ) eligible
    order by eligible.id
  loop
    perform public.wipe_memory_file(target.id, null, p_user_id, 'wipe');
    if target.scope = 'project' then
      deleted_projects := deleted_projects + 1;
    end if;
  end loop;

  return deleted_projects;
end;
$$;

drop function if exists public.enable_memory_file(uuid, uuid);
create or replace function public.enable_memory_file(
  p_memory_file_id uuid,
  p_updated_by uuid
)
returns table(
  effective_enabled boolean,
  new_epoch bigint,
  new_revision bigint,
  mutation_at timestamptz,
  mutation_by uuid
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target public.memory_files%rowtype;
  changed_at timestamptz := now();
begin
  select * into target from public.memory_files
  where id = p_memory_file_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'memory_file_not_found';
  end if;
  if target.enabled then
    return query select true, target.epoch, target.revision,
      target.updated_at, target.updated_by;
    return;
  end if;
  update public.memory_files memory_file
  set enabled = true,
      epoch = target.epoch + 1,
      revision = target.revision + 1,
      learning_cutoff_at = changed_at,
      content = '',
      content_sha256 = null,
      size_bytes = 0,
      last_source_job_id = null,
      status = 'idle',
      last_error_code = null,
      last_source = 'settings',
      updated_by = p_updated_by,
      updated_at = changed_at
  where memory_file.id = target.id;
  return query select true, target.epoch + 1, target.revision + 1,
    changed_at, p_updated_by;
end;
$$;

-- Remove superseded scheduler overloads before installing the final API.
drop function if exists public.schedule_memory_consolidation(
  text, uuid, uuid, uuid, uuid, timestamptz
);
drop function if exists public.schedule_memory_consolidation(
  text, uuid, uuid, uuid, uuid, uuid, timestamptz
);
create or replace function public.schedule_memory_consolidation(
  p_surface text,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_project_id uuid,
  p_turn_id uuid,
  p_activity_id uuid,
  p_quiet_seconds integer
)
returns table(job_id uuid, generation bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  state public.memory_consolidation_states%rowtype;
  activity public.memory_conversation_activity%rowtype;
  queued_state public.memory_consolidation_states%rowtype;
  app_file public.memory_files%rowtype;
  project_file public.memory_files%rowtype;
  canonical_project_id uuid;
  terminal_message_at timestamptz;
  terminal_at timestamptz := now();
  next_quiet_until timestamptz;
  next_conversation_generation bigint;
  actor_generation bigint;
  actor_job_id uuid;
  queued_job_id uuid;
  cursor_advances boolean;
  actor_cursor_advances boolean;
  app_turn_eligible boolean;
  app_enabled boolean;
  project_enabled boolean;
  pending_actor_ids uuid[];
  -- The workspace whose memory this conversation's actors learn into: a
  -- team organization, or null for Personal.
  workspace_org_id uuid;
begin
  if p_surface not in ('chat', 'word', 'tabular')
    or p_turn_id is null or p_activity_id is null
    or p_quiet_seconds < 1 or p_quiet_seconds > 3600
  then
    raise exception using errcode = '22023', message = 'invalid_memory_turn';
  end if;
  next_quiet_until := terminal_at + make_interval(secs => p_quiet_seconds);

  -- Lock the canonical source before activity/state/files. The terminal row is
  -- also verified here so a forged or failed assistant id is never scheduled.
  select locked.locked_project_id into canonical_project_id
  from public.lock_memory_conversation_source(
    p_surface, p_conversation_id, p_actor_user_id
  ) locked;
  if not found then return; end if;
  if p_surface = 'chat' then
    select message.created_at into terminal_message_at
    from public.chat_messages message
    where message.id = p_turn_id and message.chat_id = p_conversation_id
      and message.role = 'assistant' and message.content is not null
      and message.memory_input_message_id is not null
      and (
        message.author_user_id is null
        or message.author_user_id = p_actor_user_id
        or message.content @> jsonb_build_array(jsonb_build_object(
          'type', 'ask_inputs_response', 'author_user_id', p_actor_user_id
        ))
      )
    for key share;
  elsif p_surface = 'word' then
    select message.created_at into terminal_message_at
    from public.word_chat_messages message
    where message.id = p_turn_id and message.chat_id = p_conversation_id
      and message.role = 'assistant' and message.content is not null
      and message.memory_input_message_id is not null
      and (
        message.author_user_id is null
        or message.author_user_id = p_actor_user_id
        or message.content @> jsonb_build_array(jsonb_build_object(
          'type', 'ask_inputs_response', 'author_user_id', p_actor_user_id
        ))
      )
    for key share;
  else
    select message.created_at into terminal_message_at
    from public.tabular_review_chat_messages message
    where message.id = p_turn_id and message.chat_id = p_conversation_id
      and message.role = 'assistant' and message.content is not null
      and message.memory_input_message_id is not null
      and (
        message.author_user_id is null
        or message.author_user_id = p_actor_user_id
        or message.content @> jsonb_build_array(jsonb_build_object(
          'type', 'ask_inputs_response', 'author_user_id', p_actor_user_id
        ))
      )
    for key share;
  end if;
  if terminal_message_at is null then return; end if;
  if p_project_id is not null and p_project_id is distinct from canonical_project_id then
    raise exception using errcode = '22023', message = 'invalid_memory_project';
  end if;
  app_turn_eligible := public.memory_source_allows_app_memory(
    p_surface, p_conversation_id, p_actor_user_id, canonical_project_id
  );

  insert into public.memory_conversation_activity(
    surface, conversation_id, actor_user_id, quiet_until
  ) values (
    p_surface, p_conversation_id, p_actor_user_id, next_quiet_until
  ) on conflict (surface, conversation_id) do nothing;
  select * into activity from public.memory_conversation_activity current_activity
  where current_activity.surface = p_surface
    and current_activity.conversation_id = p_conversation_id
  for update;
  if not found or activity.deleted_at is not null then return; end if;

  delete from public.memory_conversation_turn_leases lease
  where lease.surface = p_surface
    and lease.conversation_id = p_conversation_id
    and lease.activity_id = p_activity_id
    and lease.actor_user_id is not distinct from p_actor_user_id;
  if not found then return; end if;
  if p_surface = 'chat' then
    update public.chat_messages message
    set memory_eligible_at = terminal_at,
        memory_app_eligible_at = case
          when app_turn_eligible then terminal_at else null end
    where message.id = p_turn_id and message.chat_id = p_conversation_id;
  elsif p_surface = 'word' then
    update public.word_chat_messages message
    set memory_eligible_at = terminal_at,
        memory_app_eligible_at = case
          when app_turn_eligible then terminal_at else null end
    where message.id = p_turn_id and message.chat_id = p_conversation_id;
  else
    update public.tabular_review_chat_messages message
    set memory_eligible_at = terminal_at,
        memory_app_eligible_at = case
          when app_turn_eligible then terminal_at else null end
    where message.id = p_turn_id and message.chat_id = p_conversation_id;
  end if;
  delete from public.memory_conversation_turn_leases lease
  where lease.surface = p_surface
    and lease.conversation_id = p_conversation_id
    and lease.expires_at <= terminal_at;

  cursor_advances := activity.latest_turn_message_at is null
    or (terminal_message_at, p_turn_id) >
       (activity.latest_turn_message_at, activity.latest_turn_id);
  next_conversation_generation := activity.generation + 1;
  update public.memory_conversation_activity current_activity
  set generation = next_conversation_generation,
      latest_turn_id = case when cursor_advances
        then p_turn_id else current_activity.latest_turn_id end,
      latest_turn_message_at = case when cursor_advances
        then terminal_message_at else current_activity.latest_turn_message_at end,
      latest_turn_completed_at = terminal_at,
      latest_turn_actor_user_id = case when cursor_advances
        then p_actor_user_id else current_activity.latest_turn_actor_user_id end,
      project_id = case
        when current_activity.project_id is distinct from canonical_project_id
          then canonical_project_id
        else current_activity.project_id
      end,
      project_curator_actor_user_id = case
        when canonical_project_id is null then null
        when p_project_id is not null then p_actor_user_id
        when current_activity.project_id is distinct from canonical_project_id then null
        else current_activity.project_curator_actor_user_id
      end,
      quiet_until = next_quiet_until,
      actor_user_id = p_actor_user_id,
      updated_at = terminal_at
  where current_activity.surface = p_surface
    and current_activity.conversation_id = p_conversation_id
  returning current_activity.* into activity;

  insert into public.memory_consolidation_states(
    surface, conversation_id, actor_user_id, project_id, source_epoch
  ) values (
    p_surface, p_conversation_id, p_actor_user_id, p_project_id,
    activity.source_epoch
  ) on conflict (surface, conversation_id, actor_user_id) do nothing;
  select * into state from public.memory_consolidation_states current_state
  where current_state.surface = p_surface
    and current_state.conversation_id = p_conversation_id
    and current_state.actor_user_id = p_actor_user_id
  for update;
  if not found then
    -- The upsert above guarantees the row; a miss means it was deleted under
    -- us. Every later statement keys on state.id, so continuing would be a
    -- silent no-op that looks exactly like "nothing to schedule".
    raise exception using errcode = 'P0001', message = 'memory_state_missing';
  end if;

  actor_cursor_advances := state.latest_terminal_message_at is null
    or (terminal_message_at, p_turn_id) >
       (state.latest_terminal_message_at, state.latest_turn_id);
  actor_generation := state.generation + 1;
  update public.memory_consolidation_states current_state
  set generation = actor_generation,
      conversation_generation = next_conversation_generation,
      source_epoch = activity.source_epoch,
      latest_turn_id = case when actor_cursor_advances
        then p_turn_id else current_state.latest_turn_id end,
      latest_terminal_message_at = case when actor_cursor_advances
        then terminal_message_at else current_state.latest_terminal_message_at end,
      latest_terminal_at = terminal_at,
      project_id = case when p_project_id is not null
        then p_project_id else current_state.project_id end,
      run_after = next_quiet_until,
      status = 'idle',
      last_error_code = null,
      updated_at = terminal_at
  where current_state.id = state.id;

  -- Extend the global quiet generation without losing any actor's most recent
  -- successful cursor. The retained project curator is also rearmed even when
  -- their app cursor was already processed, so a viewer's later project turn
  -- can still be learned by a currently-authorized editor.
  update public.memory_consolidation_states rearmed
  set generation = rearmed.generation + 1,
      conversation_generation = next_conversation_generation,
      source_epoch = activity.source_epoch,
      run_after = next_quiet_until,
      status = 'idle',
      last_error_code = null,
      updated_at = terminal_at
  where rearmed.surface = p_surface
    and rearmed.conversation_id = p_conversation_id
    and rearmed.id <> state.id
    and rearmed.latest_turn_id is not null
    and (
      rearmed.processed_generation < rearmed.generation
      or rearmed.actor_user_id = activity.project_curator_actor_user_id
    );

  workspace_org_id := public.memory_source_org_id(p_surface, p_conversation_id);
  perform public.ensure_user_memory_file(pending.actor_user_id, workspace_org_id)
  from (
    select distinct candidate.actor_user_id
    from public.memory_consolidation_states candidate
    where candidate.surface = p_surface
      and candidate.conversation_id = p_conversation_id
      and candidate.latest_turn_id is not null
      and candidate.processed_generation < candidate.generation
  ) pending;
  if activity.project_id is not null then
    insert into public.memory_files(scope, project_id, enabled)
    values ('project', activity.project_id, true)
    on conflict do nothing;
  end if;

  -- Lock every file this turn may touch, in id order, through the unique
  -- indexes. The obvious "user_id in (subquery) or project_id = ..." shape
  -- cannot use either index under a top-level OR and scanned (and row
  -- locked) the whole table on every assistant turn.
  select coalesce(array_agg(distinct pending.actor_user_id), '{}')
  into pending_actor_ids
  from public.memory_consolidation_states pending
  where pending.surface = p_surface
    and pending.conversation_id = p_conversation_id
    and pending.latest_turn_id is not null
    and pending.processed_generation < pending.generation;
  perform memory_file.id
  from public.memory_files memory_file
  where memory_file.id in (
      select locked_user_file.id from public.memory_files locked_user_file
      where locked_user_file.scope = 'user'
        and locked_user_file.user_id = any(pending_actor_ids)
        and locked_user_file.org_id is not distinct from workspace_org_id
      union all
      select locked_project_file.id
      from public.memory_files locked_project_file
      where locked_project_file.scope = 'project'
        and locked_project_file.project_id = activity.project_id
    )
  order by memory_file.id
  for update;

  for queued_state in
    select pending.* from public.memory_consolidation_states pending
    where pending.surface = p_surface
      and pending.conversation_id = p_conversation_id
      and pending.latest_turn_id is not null
      and pending.processed_generation < pending.generation
    order by pending.actor_user_id, pending.id
    for update
  loop
    select * into app_file from public.memory_files memory_file
    where memory_file.scope = 'user'
      and memory_file.user_id = queued_state.actor_user_id
      and memory_file.org_id is not distinct from workspace_org_id;
    app_enabled := coalesce(app_file.enabled, false)
      and public.memory_source_allows_app_memory(
        p_surface, p_conversation_id, queued_state.actor_user_id,
        activity.project_id
      );
    project_enabled := false;
    if activity.project_id is not null
      and queued_state.actor_user_id = activity.project_curator_actor_user_id
      and queued_state.project_id = activity.project_id
    then
      select * into project_file from public.memory_files memory_file
      where memory_file.scope = 'project'
        and memory_file.project_id = activity.project_id;
      project_enabled := coalesce(project_file.enabled, false);
    end if;

    if not app_enabled and not project_enabled then
      update public.memory_consolidation_states finished_state
      set processed_generation = queued_state.generation,
          status = 'idle', updated_at = terminal_at
      where finished_state.id = queued_state.id;
      continue;
    end if;

    queued_job_id := gen_random_uuid();
    insert into public.db_jobs(
      id, kind, payload, max_attempts, run_at, dedupe_key
    ) values (
      queued_job_id,
      'memory.consolidate',
      jsonb_build_object(
        'stateId', queued_state.id,
        'generation', queued_state.generation,
        'surface', queued_state.surface,
        'conversationId', queued_state.conversation_id,
        'actorUserId', queued_state.actor_user_id,
        'projectId', queued_state.project_id,
        'turnId', queued_state.latest_turn_id,
        'terminalAt', queued_state.latest_terminal_at,
        'projectTurnId', activity.latest_turn_id,
        'projectTerminalAt', activity.latest_turn_completed_at,
        'conversationGeneration', next_conversation_generation,
        'sourceEpoch', queued_state.source_epoch,
        'appEpoch', case when app_enabled then app_file.epoch else null end,
        'appOrgId', case when app_enabled then app_file.org_id else null end,
        'projectEpoch', case when project_enabled then project_file.epoch else null end
      ),
      5,
      next_quiet_until,
      'memory:' || queued_state.id::text || ':' ||
        queued_state.generation::text || ':' || next_conversation_generation::text
    );
    update public.memory_consolidation_states scheduled_state
    set status = 'scheduled', updated_at = terminal_at
    where scheduled_state.id = queued_state.id;
    if app_enabled then
      update public.memory_files memory_file
      set status = case when memory_file.status = 'processing'
        then memory_file.status else 'scheduled' end
      where memory_file.id = app_file.id;
    end if;
    if project_enabled then
      update public.memory_files memory_file
      set status = case when memory_file.status = 'processing'
        then memory_file.status else 'scheduled' end
      where memory_file.id = project_file.id;
    end if;
    if queued_state.id = state.id then actor_job_id := queued_job_id; end if;
  end loop;

  if actor_job_id is not null then
    return query select actor_job_id, actor_generation;
  end if;
end;
$$;

create or replace function public.set_memory_consolidation_status(
  p_state_id uuid,
  p_generation bigint,
  p_status text,
  p_error_code text default null,
  p_mark_processed boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  state public.memory_consolidation_states%rowtype;
begin
  if p_status not in ('idle', 'processing', 'failed') then
    raise exception using errcode = '22023', message = 'invalid_memory_status';
  end if;
  select * into state from public.memory_consolidation_states
  where id = p_state_id for update;
  if not found or state.generation <> p_generation then
    return false;
  end if;
  update public.memory_consolidation_states
  set status = p_status,
      processed_generation = case
        when p_mark_processed then greatest(processed_generation, p_generation)
        else processed_generation
      end,
      last_error_code = p_error_code,
      updated_at = now()
  where id = state.id;
  return true;
end;
$$;

create or replace function public.refresh_memory_file_status(
  p_memory_file_id uuid,
  p_expected_epoch bigint,
  p_current_job_id uuid,
  p_requested_status text,
  p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target public.memory_files%rowtype;
  next_status text := p_requested_status;
begin
  if p_requested_status not in ('idle', 'scheduled', 'processing', 'failed') then
    raise exception using errcode = '22023', message = 'invalid_memory_status';
  end if;
  select * into target from public.memory_files
  where id = p_memory_file_id for update;
  if not found or not target.enabled or target.epoch <> p_expected_epoch then
    return false;
  end if;
  if p_requested_status <> 'processing' then
    if exists (
      select 1 from public.db_jobs job
      where job.kind = 'memory.consolidate'
        and job.id <> p_current_job_id
        and job.status = 'running'
        and (
          (target.scope = 'user'
            and job.payload->>'actorUserId' = target.user_id::text
            and job.payload->>'appEpoch' = target.epoch::text
            -- A person has one memory per workspace, and their epochs are
            -- counted separately: a job for one is not a job for another.
            and job.payload->>'appOrgId' is not distinct from target.org_id::text)
          or
          (target.scope = 'project'
            and job.payload->>'projectId' = target.project_id::text
            and job.payload->>'projectEpoch' = target.epoch::text)
        )
    ) then
      next_status := 'processing';
    elsif exists (
      select 1 from public.db_jobs job
      where job.kind = 'memory.consolidate'
        and job.id <> p_current_job_id
        and job.status = 'pending'
        and (
          (target.scope = 'user'
            and job.payload->>'actorUserId' = target.user_id::text
            and job.payload->>'appEpoch' = target.epoch::text
            -- A person has one memory per workspace, and their epochs are
            -- counted separately: a job for one is not a job for another.
            and job.payload->>'appOrgId' is not distinct from target.org_id::text)
          or
          (target.scope = 'project'
            and job.payload->>'projectId' = target.project_id::text
            and job.payload->>'projectEpoch' = target.epoch::text)
        )
    ) then
      next_status := 'scheduled';
    end if;
  end if;
  update public.memory_files
  set status = next_status,
      last_error_code = case
        when next_status = 'failed' then p_error_code
        else null
      end,
      updated_at = now()
  where id = target.id;
  return true;
end;
$$;

-- Access-scope guards. The backend uses service_role and therefore bypasses
-- RLS; these triggers are the database's hard boundary against mixed direct
-- and organization access.
create or replace function public.validate_direct_access_scope()
returns trigger
language plpgsql
set search_path = public
as $$
declare invalid_scope boolean;
begin
  case tg_table_name
    when 'project_access_grants' then
      select (p.org_id is not null or p.archived_at is not null) into invalid_scope
      from public.projects p where p.id = new.project_id for update;
    when 'chat_access_grants' then
      select (c.project_id is not null or c.archived_at is not null) into invalid_scope
      from public.chats c where c.id = new.chat_id for update;
    when 'tabular_review_access_grants' then
      select (tr.project_id is not null or tr.archived_at is not null) into invalid_scope
      from public.tabular_reviews tr where tr.id = new.tabular_review_id for update;
    when 'workflow_shares' then
      select (w.org_id is not null or w.archived_at is not null) into invalid_scope
      from public.workflows w where w.id = new.workflow_id for update;
    else
      raise exception 'Unsupported direct access table';
  end case;
  if coalesce(invalid_scope, true) then
    raise exception 'Direct grants are not allowed for organization or inherited content'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger project_access_grants_scope_guard before insert or update
  on public.project_access_grants for each row
  execute procedure public.validate_direct_access_scope();
create trigger chat_access_grants_scope_guard before insert or update
  on public.chat_access_grants for each row
  execute procedure public.validate_direct_access_scope();
create trigger tabular_review_access_grants_scope_guard before insert or update
  on public.tabular_review_access_grants for each row
  execute procedure public.validate_direct_access_scope();
create trigger workflow_shares_scope_guard before insert or update
  on public.workflow_shares for each row
  execute procedure public.validate_direct_access_scope();

create or replace function public.validate_org_access_override()
returns trigger
language plpgsql
set search_path = public
as $$
declare resource_org_id uuid;
declare resource_creator_id uuid;
declare resource_visibility text;
declare member_role text;
declare archived timestamptz;
begin
  case tg_table_name
    when 'project_org_access_overrides' then
      select p.org_id, p.user_id, p.visibility, p.archived_at
        into resource_org_id, resource_creator_id, resource_visibility, archived
      from public.projects p where p.id = new.project_id for update;
    when 'workflow_org_access_overrides' then
      select w.org_id, w.user_id, w.visibility, w.archived_at
        into resource_org_id, resource_creator_id, resource_visibility, archived
      from public.workflows w where w.id = new.workflow_id for update;
    when 'playbook_org_access_overrides' then
      -- Playbooks are never archived.
      select b.org_id, b.user_id, b.visibility, null::timestamptz
        into resource_org_id, resource_creator_id, resource_visibility, archived
      from public.playbooks b where b.id = new.playbook_id for update;
    else
      raise exception 'Unsupported organization override table';
  end case;

  if archived is not null then
    raise exception 'Archived work must be restored by an organization owner' using errcode='23514';
  end if;
  if resource_org_id is null or resource_org_id is distinct from new.org_id then
    raise exception 'Organization override does not match the resource organization'
      using errcode = '23514';
  end if;
  if resource_creator_id = new.user_id then
    raise exception 'The creator is always an owner'
      using errcode = '23514';
  end if;
  select m.role into member_role
  from public.org_members m
  where m.org_id = new.org_id and m.user_id = new.user_id
  for key share;
  if not found then
    raise exception 'Organization access overrides require active membership'
      using errcode = '23514';
  end if;
  -- An organization owner owns every public item, so there is nothing to
  -- give or deny them there. A private item is not theirs unless shared, so
  -- there they are given a role like any other member.
  if member_role = 'owner' and resource_visibility = 'organization' then
    raise exception 'Organization owners always own a public item'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger project_org_access_overrides_guard before insert or update
  on public.project_org_access_overrides for each row
  execute procedure public.validate_org_access_override();
create trigger workflow_org_access_overrides_guard before insert or update
  on public.workflow_org_access_overrides for each row
  execute procedure public.validate_org_access_override();
create trigger playbook_org_access_overrides_guard before insert or update
  on public.playbook_org_access_overrides for each row
  execute procedure public.validate_org_access_override();

-- An organization Owner owns every PUBLIC item, implicitly and immutably.
-- Remove any former override on one when somebody is promoted to owner, so
-- management UIs never present it as an editable assignment. Their roles on
-- private items are kept: those are not theirs by office, and a promotion
-- must not cost them a matter they were working on. An admin has no standing
-- of their own on content, so theirs is kept everywhere.
create or replace function public.cleanup_org_admin_access_overrides()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.role = 'owner' then
    delete from public.project_org_access_overrides o
    using public.projects p
    where o.org_id = new.org_id and o.user_id = new.user_id
      and p.id = o.project_id and p.visibility = 'organization';
    delete from public.workflow_org_access_overrides o
    using public.workflows w
    where o.org_id = new.org_id and o.user_id = new.user_id
      and w.id = o.workflow_id and w.visibility = 'organization';
    delete from public.playbook_org_access_overrides o
    using public.playbooks b
    where o.org_id = new.org_id and o.user_id = new.user_id
      and b.id = o.playbook_id and b.visibility = 'organization';
  end if;
  return new;
end;
$$;

drop trigger if exists org_members_cleanup_admin_overrides on public.org_members;
create trigger org_members_cleanup_admin_overrides
  after insert or update of role on public.org_members
  for each row execute procedure public.cleanup_org_admin_access_overrides();

-- What happens to a member's work when they leave.
--
-- Public or shared work without another owner needs a successor. Private,
-- unshared work is archived for 30 days; its titles are never returned in
-- the departure preview. Only organization owners can recover it.
-- Other owners preserve their items. Departing members lose their grants,
-- so rejoining later does not silently restore their former access.
-- Personal workspaces are unaffected.
create table if not exists public.org_departure_archives (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('project','workflow','chat','tabular_review','document')),
  item_id uuid not null,
  former_user_id uuid references auth.users(id) on delete set null,
  title text not null,
  archived_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  unique(kind, item_id)
);
create index if not exists org_departure_archives_org on public.org_departure_archives(org_id, archived_at, id);
create index if not exists org_departure_archives_expiry on public.org_departure_archives(expires_at);
alter table public.org_departure_archives enable row level security;
revoke all on public.org_departure_archives from anon, authenticated;
grant all on public.org_departure_archives to service_role;

-- Unlike personal history, the organization's audit trail survives erasure
-- of the departing account. No email or private item title is copied here.
create table if not exists public.org_departure_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists org_departure_events_org on public.org_departure_events(org_id, created_at);
alter table public.org_departure_events enable row level security;
revoke all on public.org_departure_events from anon, authenticated;
grant all on public.org_departure_events to service_role;

create or replace function public.org_default_departure_successor(p_org_id uuid, p_departing uuid[])
returns uuid language sql stable set search_path = public as $$
  select m.user_id from public.org_members m join public.organizations o on o.id=m.org_id
  where m.org_id=p_org_id and m.role='owner' and not (m.user_id=any(p_departing))
  order by (m.user_id=o.created_by) desc, m.created_at, m.user_id limit 1;
$$;

-- Standalone library files referenced by retained conversations/reviews are
-- dependencies, even though their original upload had no project container.
create or replace function public.org_item_document_ids(p_kind text, p_item_id uuid)
returns table(document_id uuid) language sql stable set search_path = public as $$
  select distinct d.id from public.documents d where
    (p_kind='project' and (d.project_id=p_item_id
      or exists(select 1 from public.chats c join public.chat_messages m on m.chat_id=c.id
        where c.project_id=p_item_id and m.files @> jsonb_build_array(jsonb_build_object('document_id',d.id::text)))
      or exists(select 1 from public.tabular_reviews r where r.project_id=p_item_id and (
        r.document_ids ? d.id::text
        or exists(select 1 from public.tabular_review_rows row where row.review_id=r.id and row.document_id=d.id)
        or exists(select 1 from public.tabular_review_rows row join public.tabular_review_row_sources source on source.row_id=row.id
          where row.review_id=r.id and source.document_id=d.id)))))
    or (p_kind='workflow' and d.workflow_id=p_item_id)
    or (p_kind='chat' and exists (
      select 1 from public.chat_messages m where m.chat_id=p_item_id
        and m.files @> jsonb_build_array(jsonb_build_object('document_id',d.id::text))))
    or (p_kind='tabular_review' and (
      exists (select 1 from public.tabular_reviews r where r.id=p_item_id and r.document_ids ? d.id::text)
      or exists (select 1 from public.tabular_review_rows r where r.review_id=p_item_id and r.document_id=d.id)
      or exists (select 1 from public.tabular_review_row_sources s join public.tabular_review_rows r on r.id=s.row_id
        where r.review_id=p_item_id and s.document_id=d.id)));
$$;

create or replace function public.org_members_departure_items(p_org_id uuid,p_user_ids uuid[])
returns table(kind text,item_id uuid,title text,disposition text)
language sql stable set search_path = public as $$
  with roots as (
select 'project'::text kind,item.id item_id,
    case when item.visibility='organization' then item.name else null::text end title,
    case when (item.visibility='organization' or exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.projects item where item.org_id=p_org_id and item.archived_at is null

    and (item.user_id=any(p_user_ids) or exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'workflow'::text kind,item.id item_id,
    case when item.visibility='organization' then item.title else null::text end title,
    case when (item.visibility='organization' or exists (select 1 from public.workflow_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.workflow_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.workflows item where item.org_id=p_org_id and item.archived_at is null

    and (item.user_id=any(p_user_ids) or exists (select 1 from public.workflow_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.workflow_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.workflow_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.workflow_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'chat'::text kind,item.id item_id,
    null::text title,
    case when (exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.chats item where item.org_id=p_org_id and item.archived_at is null
    and item.project_id is null
    and (item.user_id=any(p_user_ids) or exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'tabular_review'::text kind,item.id item_id,
    null::text title,
    case when (exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.tabular_reviews item where item.org_id=p_org_id and item.archived_at is null
    and item.project_id is null
    and (item.user_id=any(p_user_ids) or exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
  ), documents as (
    select 'document'::text kind,d.id item_id,null::text title,
      case when exists (
        select 1 from public.chats c
        where c.org_id=p_org_id and c.archived_at is null
          and not exists(select 1 from public.projects p where p.id=c.project_id and p.archived_at is not null)
          and exists (select 1 from public.org_item_document_ids('chat',c.id) ref where ref.document_id=d.id)
          and not exists (select 1 from roots r where r.kind='chat' and r.item_id=c.id and r.disposition='archive')
          and (c.project_id is null or not exists (select 1 from roots r where r.kind='project' and r.item_id=c.project_id and r.disposition='archive'))
      ) or exists (
        select 1 from public.tabular_reviews tr
        where tr.org_id=p_org_id and tr.archived_at is null
          and not exists(select 1 from public.projects p where p.id=tr.project_id and p.archived_at is not null)
          and exists (select 1 from public.org_item_document_ids('tabular_review',tr.id) ref where ref.document_id=d.id)
          and not exists (select 1 from roots r where r.kind='tabular_review' and r.item_id=tr.id and r.disposition='archive')
          and (tr.project_id is null or not exists (select 1 from roots r where r.kind='project' and r.item_id=tr.project_id and r.disposition='archive'))
      ) then 'transfer' else 'archive' end disposition
    from public.documents d where d.org_id=p_org_id and d.user_id=any(p_user_ids)
      and d.project_id is null and d.workflow_id is null and d.archived_at is null
  ) select * from roots union all select * from documents;
$$;

revoke all on function public.org_members_departure_items(uuid, uuid[])
  from public, anon, authenticated;
grant execute on function public.org_members_departure_items(uuid, uuid[])
  to service_role;

create or replace function public.org_member_sole_owned_items(p_org_id uuid,p_user_id uuid)
returns table(kind text,item_id uuid,title text) language sql stable set search_path = public as $$
  select i.kind,i.item_id,i.title from public.org_members_departure_items(p_org_id,array[p_user_id]) i where disposition='transfer';
$$;

-- Make `p_to_user_id` the Owner of everything `p_from_user_id` alone owns in
-- the organization, and say how many items that was. The successor must be
-- another member; the override tables' own guard checks the rest.
create or replace function public.assign_org_member_items(p_org_id uuid,p_from_user_id uuid,p_to_user_id uuid,p_assigned_by uuid)
returns integer language plpgsql set search_path = public as $$
declare item record; assigned integer:=0;
begin
  if p_to_user_id is null or p_to_user_id=p_from_user_id or not exists (
    select 1 from public.org_members where org_id=p_org_id and user_id=p_to_user_id
  ) then raise exception 'Choose another current organization member' using errcode='23514'; end if;
  for item in select * from public.org_member_sole_owned_items(p_org_id,p_from_user_id) loop
    perform public.assign_org_departure_item(p_org_id,item.kind,item.item_id,p_to_user_id,p_assigned_by);
    assigned:=assigned+1;
  end loop;
  return assigned;
end;
$$;

-- The standalone chats and tabular reviews of `p_user_id` in `p_org_id` that
-- nobody else owns: the ones that go when they leave. One that another
-- member holds an Owner grant on stays, with that member.
create or replace function public.org_member_private_standalone(p_org_id uuid,p_user_id uuid)
returns table(kind text,item_id uuid) language sql stable set search_path = public as $$
  select i.kind,i.item_id from public.org_members_departure_items(p_org_id,array[p_user_id]) i
  where disposition='archive' and kind in ('chat','tabular_review','document');
$$;


create or replace function public.cleanup_removed_org_member_overrides()
returns trigger language plpgsql set search_path = public as $$
declare item record; successor uuid; actor uuid; item_table text; item_title text;
declare snapshot jsonb;
begin
  perform 1 from public.organizations where id=old.org_id for update;
  if not found then return old; end if;
  if public.org_is_team(old.org_id) then
    successor:=coalesce(nullif(current_setting('northwrit.departure_successor',true),'')::uuid,
      public.org_default_departure_successor(old.org_id,array[old.user_id]));
    actor:=coalesce(nullif(current_setting('northwrit.departure_actor',true),'')::uuid,successor);
    -- Sharing writes lock their parent. Lock roots before classifying them.
    perform id from public.projects where org_id=old.org_id order by id for update;
    perform id from public.workflows where org_id=old.org_id order by id for update;
    perform id from public.chats where org_id=old.org_id order by id for update;
    perform id from public.tabular_reviews where org_id=old.org_id order by id for update;
    perform id from public.documents where org_id=old.org_id order by id for update;
    select coalesce(jsonb_agg(to_jsonb(i)),'[]') into snapshot
      from public.org_members_departure_items(old.org_id,array[old.user_id]) i;
    for item in select * from jsonb_to_recordset(snapshot) as x(kind text,item_id uuid,title text,disposition text) loop
      if item.disposition='transfer' then
        if successor is null or successor=old.user_id then
          raise exception 'An organization must keep at least one owner' using errcode='23514';
        end if;
        perform public.assign_org_departure_item(old.org_id,item.kind,item.item_id,successor,actor);
      else
        item_table:=case item.kind when 'project' then 'projects' when 'workflow' then 'workflows'
          when 'chat' then 'chats' when 'tabular_review' then 'tabular_reviews' else 'documents' end;
        if item.kind='document' then
          select coalesce(v.filename,'Untitled document') into item_title from public.documents d
            left join public.document_versions v on v.id=d.current_version_id where d.id=item.item_id;
        else
          execute format('select coalesce(%I, ''Untitled'') from public.%I where id=$1',
            case when item.kind='project' then 'name' else 'title' end,item_table) into item_title using item.item_id;
        end if;
        insert into public.org_departure_archives(org_id,kind,item_id,former_user_id,title)
          values(old.org_id,item.kind,item.item_id,old.user_id,item_title) on conflict(kind,item_id) do nothing;
        -- Null creator prevents a re-invited member reclaiming archived work.
        execute format('update public.%I set archived_at=now(),user_id=null where id=$1',item_table) using item.item_id;
        if item.kind='chat' then delete from public.chat_access_grants where chat_id=item.item_id;
        elsif item.kind='tabular_review' then delete from public.tabular_review_access_grants where tabular_review_id=item.item_id;
        end if;
      end if;
      insert into public.org_departure_events(org_id,actor_id,action,detail) values(old.org_id,actor,
        case when item.disposition='transfer' then 'item.transferred' else 'item.archived' end,
        jsonb_build_object('kind',item.kind,'item_id',item.item_id,'assigned_to',case when item.disposition='transfer' then successor end));
    end loop;
    insert into public.org_departure_events(org_id,actor_id,action,detail)
      values(old.org_id,actor,'member.departed',jsonb_build_object('transferred',
        (select count(*) from jsonb_array_elements(snapshot) x where x->>'disposition'='transfer'),
        'archived',(select count(*) from jsonb_array_elements(snapshot) x where x->>'disposition'='archive')));
  end if;
  if public.org_is_team(old.org_id) then
    update public.projects set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.workflows set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.chats set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.tabular_reviews set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.documents set user_id=null where org_id=old.org_id and user_id=old.user_id;
  end if;
  delete from public.project_org_access_overrides where org_id=old.org_id and user_id=old.user_id;
  delete from public.workflow_org_access_overrides where org_id=old.org_id and user_id=old.user_id;
  delete from public.chat_access_grants g using public.chats c,public.user_profiles p
    where g.chat_id=c.id and c.org_id=old.org_id and p.user_id=old.user_id and g.email=lower(p.email);
  delete from public.tabular_review_access_grants g using public.tabular_reviews r,public.user_profiles p
    where g.tabular_review_id=r.id and r.org_id=old.org_id and p.user_id=old.user_id and g.email=lower(p.email);
  return old;
end;
$$;

create trigger org_members_cleanup_access_overrides before delete
  on public.org_members for each row
  execute procedure public.cleanup_removed_org_member_overrides();

revoke all on function public.org_member_sole_owned_items(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.assign_org_member_items(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.org_member_private_standalone(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.org_member_sole_owned_items(uuid, uuid)
  to service_role;
grant execute on function public.assign_org_member_items(uuid, uuid, uuid, uuid)
  to service_role;
grant execute on function public.org_member_private_standalone(uuid, uuid)
  to service_role;

create or replace function public.sync_project_child_org_id()
returns trigger
language plpgsql
set search_path = public
as $$
declare parent_org_id uuid;
begin
  if new.project_id is null then return new; end if;
  select p.org_id into parent_org_id
  from public.projects p where p.id = new.project_id for key share;
  if not found then
    raise exception 'Project not found' using errcode = '23503';
  end if;
  new.org_id := parent_org_id;
  return new;
end;
$$;

create trigger chats_sync_project_org before insert or update of project_id, org_id
  on public.chats for each row execute procedure public.sync_project_child_org_id();
create trigger tabular_reviews_sync_project_org before insert or update of project_id, org_id
  on public.tabular_reviews for each row execute procedure public.sync_project_child_org_id();
create trigger documents_sync_project_org before insert or update of project_id, org_id
  on public.documents for each row execute procedure public.sync_project_child_org_id();

create or replace function public.cleanup_inherited_direct_grants()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_table_name = 'projects' then
    if new.org_id is not null then
      delete from public.project_access_grants where project_id = new.id;
    end if;
    delete from public.project_org_access_overrides
    where project_id = new.id and org_id is distinct from new.org_id;
  elsif tg_table_name = 'chats' then
    if new.project_id is not null then
      delete from public.chat_access_grants where chat_id = new.id;
    end if;
  elsif tg_table_name = 'tabular_reviews' then
    if new.project_id is not null then
      delete from public.tabular_review_access_grants where tabular_review_id = new.id;
    end if;
  elsif tg_table_name = 'workflows' then
    if new.org_id is not null then
      delete from public.workflow_shares where workflow_id = new.id;
    end if;
    delete from public.workflow_org_access_overrides
    where workflow_id = new.id and org_id is distinct from new.org_id;
  end if;
  return new;
end;
$$;

create trigger projects_cleanup_direct_grants after insert or update of org_id
  on public.projects for each row execute procedure public.cleanup_inherited_direct_grants();
create trigger chats_cleanup_direct_grants after insert or update of project_id, org_id
  on public.chats for each row execute procedure public.cleanup_inherited_direct_grants();
create trigger tabular_reviews_cleanup_direct_grants after insert or update of project_id, org_id
  on public.tabular_reviews for each row execute procedure public.cleanup_inherited_direct_grants();
create trigger workflows_cleanup_direct_grants after insert or update of org_id
  on public.workflows for each row execute procedure public.cleanup_inherited_direct_grants();

revoke all on public.user_profiles from anon, authenticated;
revoke all on public.organizations from anon, authenticated;
revoke all on public.org_members from anon, authenticated;
revoke all on public.org_invitations from anon, authenticated;
revoke all on public.project_access_grants from anon, authenticated;
revoke all on public.project_org_access_overrides from anon, authenticated;
revoke all on public.projects from anon, authenticated;
revoke all on public.project_subfolders from anon, authenticated;
revoke all on public.library_folders from anon, authenticated;
revoke all on public.documents from anon, authenticated;
revoke all on public.document_versions from anon, authenticated;
revoke all on public.upload_sessions from anon, authenticated;
revoke all on public.upload_session_files from anon, authenticated;
revoke all on public.upload_processing_jobs from anon, authenticated;
revoke all on public.document_edits from anon, authenticated;
revoke all on public.workflows from anon, authenticated;
revoke all on public.hidden_workflows from anon, authenticated;
revoke all on public.workflow_shares from anon, authenticated;
revoke all on public.workflow_org_access_overrides from anon, authenticated;
revoke all on public.workflow_open_source_submissions from anon, authenticated;
revoke all on public.northwrit_workflows from anon, authenticated;
revoke all on public.northwrit_workflow_assets from anon, authenticated;
revoke all on public.workflow_addons from anon, authenticated;
revoke all on public.chats from anon, authenticated;
revoke all on public.chat_access_grants from anon, authenticated;
revoke all on public.chat_messages from anon, authenticated;
revoke all on public.word_documents from anon, authenticated;
revoke all on public.word_chats from anon, authenticated;
revoke all on public.word_chat_messages from anon, authenticated;
revoke all on public.word_document_edits from anon, authenticated;
revoke all on public.tabular_reviews from anon, authenticated;
revoke all on public.tabular_review_access_grants from anon, authenticated;
revoke all on public.tabular_review_legacy_shares from anon, authenticated;
revoke all on public.tabular_cells from anon, authenticated;
revoke all on public.tabular_review_rows from anon, authenticated;
revoke all on public.tabular_review_row_sources from anon, authenticated;
revoke all on public.tabular_review_chats from anon, authenticated;
revoke all on public.tabular_review_chat_messages from anon, authenticated;
revoke all on public.user_api_keys from anon, authenticated;
revoke all on public.org_api_keys from anon, authenticated;
revoke all on public.auth_handoff_tickets from anon, authenticated;
revoke all on public.user_router_models from anon, authenticated;
revoke all on public.org_router_models from anon, authenticated;
revoke all on public.org_logos from anon, authenticated;
revoke all on public.user_mcp_connectors from anon, authenticated;
revoke all on public.user_mcp_oauth_tokens from anon, authenticated;
revoke all on public.user_mcp_oauth_states from anon, authenticated;
revoke all on public.user_mcp_connector_tools from anon, authenticated;
revoke all on public.user_mcp_tool_audit_logs from anon, authenticated;
revoke all on public.courtlistener_citation_index from anon, authenticated;
revoke all on public.courtlistener_opinion_cluster_index from anon, authenticated;
revoke all on public.audit_events from anon, authenticated;
revoke all on public.db_jobs from anon, authenticated;
revoke all on public.playbooks from anon, authenticated;
revoke all on public.playbook_runs from anon, authenticated;
revoke all on public.playbook_imports from anon, authenticated;
revoke all on public.playbook_sources from anon, authenticated;
revoke all on public.playbook_shares from anon, authenticated;
revoke all on public.playbook_org_access_overrides from anon, authenticated;
revoke all on public.memory_files from anon, authenticated;
revoke all on public.memory_consolidation_states from anon, authenticated;
revoke all on public.memory_conversation_activity from anon, authenticated;
revoke all on public.memory_conversation_turn_leases from anon, authenticated;
revoke all on public.memory_consolidation_results from anon, authenticated;
revoke all on function public.replace_northwrit_workflows(text, jsonb)
  from public, anon, authenticated;
revoke all on function public.install_missing_default_workflows(text)
  from public, anon, authenticated;
revoke all on function public.install_missing_default_workflows(text, jsonb)
  from public, anon, authenticated;
revoke all on function public.claim_db_jobs(integer, integer)
  from public, anon, authenticated;
revoke all on function public.claim_db_job(uuid, integer)
  from public, anon, authenticated;
revoke all on function public.cancel_db_jobs(text[])
  from public, anon, authenticated;
revoke all on function public.create_project_with_memory(uuid, text, text, text, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.initialize_new_user_memory()
  from public, anon, authenticated;
revoke all on function public.lock_memory_conversation_source(text, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.memory_project_is_private(uuid)
  from public, anon, authenticated;
revoke all on function public.memory_source_org_id(text, uuid)
  from public, anon, authenticated;
revoke all on function public.ensure_user_memory_file(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.memory_source_allows_app_memory(text, uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.fence_memory_conversation_delete()
  from public, anon, authenticated;
revoke all on function public.write_memory_file(uuid, bigint, bigint, text, text, integer, text, uuid, text, uuid, uuid, uuid, bigint, bigint, bigint)
  from public, anon, authenticated;
revoke all on function public.wipe_memory_file(uuid, boolean, uuid, text)
  from public, anon, authenticated;
revoke all on function public.delete_user_private_memories(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.append_chat_assistant_events(uuid, uuid, uuid, jsonb, jsonb)
  from public, anon, authenticated;
revoke all on function public.append_chat_ask_inputs_response(uuid, uuid, uuid, text, jsonb)
  from public, anon, authenticated;
revoke all on function public.enable_memory_file(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.begin_memory_conversation_turn(text, uuid, uuid, uuid, integer, integer)
  from public, anon, authenticated;
revoke all on function public.release_memory_conversation_turn(text, uuid, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.schedule_memory_consolidation(text, uuid, uuid, uuid, uuid, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.set_memory_consolidation_status(uuid, bigint, text, text, boolean)
  from public, anon, authenticated;
revoke all on function public.refresh_memory_file_status(uuid, bigint, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.replace_user_router_models(uuid, text, text[])
  from public, anon, authenticated;
revoke all on function public.replace_org_router_models(uuid, text, text[])
  from public, anon, authenticated;
revoke all on function public.ensure_personal_organization(uuid)
  from public, anon, authenticated;
revoke all on function public.org_members_guard_personal()
  from public, anon, authenticated;
revoke all on function public.org_invitations_guard_personal()
  from public, anon, authenticated;
grant execute on function public.ensure_personal_organization(uuid) to service_role;
revoke all on function public.sync_org_logo_updated_at()
  from public, anon, authenticated;
revoke all on function public.begin_tabular_review_generation(uuid, timestamptz, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.renew_tabular_review_generation(uuid, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.finish_tabular_review_generation(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.create_upload_session(uuid, uuid, text, jsonb, timestamptz, jsonb, integer)
  from public, anon, authenticated;
revoke all on function public.extend_upload_session_expiry(uuid, integer, integer)
  from public, anon, authenticated;
revoke all on function public.refresh_upload_session_status(uuid)
  from public, anon, authenticated;
revoke all on function public.queue_upload_session_file_processing(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.claim_upload_processing_job(text, integer, integer)
  from public, anon, authenticated;

grant select, insert, update, delete
  on public.default_workflow_installations,
     public.quick_actions,
     public.northwrit_workflows,
     public.workflow_addons,
     public.northwrit_workflow_assets,
     public.memory_files,
     public.memory_consolidation_states,
     public.memory_conversation_activity,
     public.memory_conversation_turn_leases,
     public.memory_consolidation_results
  to service_role;

grant execute
  on function public.replace_northwrit_workflows(text, jsonb)
  to service_role;
grant execute
  on function public.install_missing_default_workflows(text)
  to service_role;
grant execute
  on function public.install_missing_default_workflows(text, jsonb)
  to service_role;
grant execute
  on function public.replace_user_router_models(uuid, text, text[])
  to service_role;
grant execute
  on function public.replace_org_router_models(uuid, text, text[])
  to service_role;
grant execute
  on function public.begin_tabular_review_generation(uuid, timestamptz, uuid, integer)
  to service_role;
grant execute
  on function public.renew_tabular_review_generation(uuid, uuid, integer)
  to service_role;
grant execute
  on function public.finish_tabular_review_generation(uuid, uuid)
  to service_role;
grant execute
  on function public.claim_db_jobs(integer, integer)
  to service_role;
grant execute
  on function public.claim_db_job(uuid, integer)
  to service_role;
grant execute
  on function public.cancel_db_jobs(text[])
  to service_role;
grant execute on function public.create_project_with_memory(uuid, text, text, text, uuid, boolean)
  to service_role;
grant execute on function public.initialize_new_user_memory()
  to service_role;
grant execute on function public.lock_memory_conversation_source(text, uuid, uuid)
  to service_role;
grant execute on function public.memory_project_is_private(uuid)
  to service_role;
grant execute
  on function public.memory_source_allows_app_memory(text, uuid, uuid, uuid)
  to service_role;
grant execute on function public.memory_source_org_id(text, uuid)
  to service_role;
grant execute on function public.ensure_user_memory_file(uuid, uuid)
  to service_role;
grant execute on function public.fence_memory_conversation_delete()
  to service_role;
grant execute
  on function public.write_memory_file(uuid, bigint, bigint, text, text, integer, text, uuid, text, uuid, uuid, uuid, bigint, bigint, bigint)
  to service_role;
grant execute
  on function public.wipe_memory_file(uuid, boolean, uuid, text)
  to service_role;
grant execute
  on function public.delete_user_private_memories(uuid, uuid)
  to service_role;
grant execute
  on function public.append_chat_assistant_events(uuid, uuid, uuid, jsonb, jsonb)
  to service_role;
grant execute
  on function public.append_chat_ask_inputs_response(uuid, uuid, uuid, text, jsonb)
  to service_role;
grant execute
  on function public.enable_memory_file(uuid, uuid)
  to service_role;
grant execute
  on function public.begin_memory_conversation_turn(text, uuid, uuid, uuid, integer, integer)
  to service_role;
grant execute
  on function public.release_memory_conversation_turn(text, uuid, uuid, integer)
  to service_role;
grant execute
  on function public.schedule_memory_consolidation(text, uuid, uuid, uuid, uuid, uuid, integer)
  to service_role;
grant execute
  on function public.set_memory_consolidation_status(uuid, bigint, text, text, boolean)
  to service_role;
grant execute on function public.refresh_memory_file_status(uuid, bigint, uuid, text, text)
  to service_role;
grant execute
  on function public.create_upload_session(uuid, uuid, text, jsonb, timestamptz, jsonb, integer)
  to service_role;
grant execute
  on function public.extend_upload_session_expiry(uuid, integer, integer)
  to service_role;
grant execute
  on function public.refresh_upload_session_status(uuid)
  to service_role;
grant execute
  on function public.queue_upload_session_file_processing(uuid, uuid, uuid)
  to service_role;
grant execute
  on function public.claim_upload_processing_job(text, integer, integer)
  to service_role;

-- Tables created by this file are owned by the database bootstrap role. The
-- backend connects as service_role, so grant it only the data privileges that
-- the direct browser roles above intentionally do not have. RLS is still
-- enabled as defense in depth; service_role bypasses it for the backend path.
--
-- NOTE: this grant targets `all tables in schema public`, so every table it
-- must cover has to already exist above this point. audit_events is therefore
-- defined *before* this block (not after it) — otherwise a fresh plain-Postgres
-- install would create the table with no service_role privileges and the
-- backend's inserts would fail permission-denied (silently, since recordAudit
-- swallows errors).
grant select, insert, update, delete
  on all tables in schema public
  to service_role;
grant usage, select
  on all sequences in schema public
  to service_role;

-- Migration date: 2026-09-14
-- Document metadata and the durable cleanup intent commit together. This also
-- covers cascades from projects, workflows and account erasure.
create or replace function public.queue_document_version_cleanup()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_keys text[] := array[]::text[];
  v_cache boolean := false;
begin
  if tg_op = 'DELETE' then
    v_keys := array[old.storage_path, old.pdf_storage_path];
    v_cache := true;
  else
    if old.storage_path is distinct from new.storage_path then
      v_keys := array_append(v_keys, old.storage_path);
      v_cache := true;
    end if;
    if old.pdf_storage_path is distinct from new.pdf_storage_path then
      v_keys := array_append(v_keys, old.pdf_storage_path);
    end if;
    if old.deleted_at is null and new.deleted_at is not null then
      v_keys := v_keys || array[old.storage_path, old.pdf_storage_path];
      v_cache := true;
    end if;
    if old.content_sha256 is distinct from new.content_sha256 then
      v_cache := true;
    end if;
  end if;
  if v_cache then
    v_keys := array_append(v_keys, 'extracted-text/' || old.id::text || '.txt');
  end if;
  select coalesce(array_agg(distinct k), array[]::text[]) into v_keys
    from unnest(v_keys) k where k is not null and k <> '';
  if cardinality(v_keys) > 0 then
    -- Do not dedupe different mutations of the same version: each may retire
    -- a different source/rendition. Repeated object deletes are idempotent.
    insert into public.db_jobs(kind, payload, max_attempts)
    values ('document.cleanup', jsonb_build_object(
      'versionId', old.id, 'keys', to_jsonb(v_keys)), 8);
  end if;
  return null;
end;
$$;
revoke all on function public.queue_document_version_cleanup() from public, anon, authenticated;
grant execute on function public.queue_document_version_cleanup() to service_role;
drop trigger if exists document_version_cleanup on public.document_versions;
create trigger document_version_cleanup
after delete or update of storage_path, pdf_storage_path, deleted_at, content_sha256
on public.document_versions for each row
execute function public.queue_document_version_cleanup();

-- Migration date: 2026-10-17
-- Retire owned files atomically with their rows, including account and
-- organization cascades. The existing storage worker retries failed deletes.
create or replace function public.queue_playbook_storage_cleanup()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := to_jsonb(old)->>tg_argv[0];
begin
  if v_key is null or v_key = '' then return null; end if;
  if tg_op = 'UPDATE' then
    if v_key is not distinct from (to_jsonb(new)->>tg_argv[0]) then
      return null;
    end if;
  end if;
  insert into public.db_jobs(kind, payload, max_attempts)
    values ('storage.cleanup', jsonb_build_object('keys', jsonb_build_array(v_key)), 8);
  return null;
end;
$$;
revoke all on function public.queue_playbook_storage_cleanup() from public, anon, authenticated;
grant execute on function public.queue_playbook_storage_cleanup() to service_role;

drop trigger if exists playbook_storage_cleanup on public.playbooks;
create trigger playbook_storage_cleanup
after delete or update of source_storage_key on public.playbooks
for each row execute function public.queue_playbook_storage_cleanup('source_storage_key');

drop trigger if exists playbook_source_storage_cleanup on public.playbook_sources;
create trigger playbook_source_storage_cleanup
after delete or update of storage_key on public.playbook_sources
for each row execute function public.queue_playbook_storage_cleanup('storage_key');

-- Authorization remains with the calling service. These are service-role-only
-- persistence primitives; a parent lock serializes number allocation and
-- activation with deletion, including concurrent requests on different hosts.
create or replace function public.create_document_version(
  p_document_id uuid, p_version jsonb, p_activate boolean default true
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := coalesce((p_version->>'id')::uuid, gen_random_uuid());
  v_row public.document_versions%rowtype;
  v_number integer;
begin
  perform 1 from public.documents where id = p_document_id for update;
  if not found then raise exception 'document_not_found' using errcode = 'P0002'; end if;
  select * into v_row from public.document_versions where id = v_id;
  if found then
    if v_row.document_id <> p_document_id or v_row.deleted_at is not null then
      raise exception 'version_identity_conflict' using errcode = '23505';
    end if;
    -- An upload retry must not overwrite metadata or reactivate an older
    -- version after somebody has already created a newer one.
    return to_jsonb(v_row);
  end if;
  v_number := (p_version->>'version_number')::integer;
  if v_number is null then
    select coalesce(max(version_number), 1) + 1 into v_number
    from public.document_versions
    where document_id = p_document_id
      and source in ('upload', 'user_upload', 'assistant_edit');
  end if;
  insert into public.document_versions(
    id, document_id, storage_path, pdf_storage_path, source, version_number,
    filename, file_type, size_bytes, page_count, textless_page_count,
    content_sha256
  ) values (
    v_id, p_document_id, p_version->>'storage_path', p_version->>'pdf_storage_path',
    coalesce(p_version->>'source', 'upload'), v_number,
    p_version->>'filename', p_version->>'file_type',
    (p_version->>'size_bytes')::integer, (p_version->>'page_count')::integer,
    (p_version->>'textless_page_count')::integer,
    p_version->>'content_sha256'
  ) returning * into v_row;
  if p_activate then
    update public.documents set current_version_id = v_id, updated_at = now()
      where id = p_document_id;
  end if;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.create_document_version(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.create_document_version(uuid, jsonb, boolean) to service_role;

create or replace function public.delete_document_version(
  p_document_id uuid, p_version_id uuid, p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_current uuid;
  v_next uuid;
  v_deleted_at timestamptz := now();
begin
  select current_version_id into v_current from public.documents
    where id = p_document_id for update;
  if not found then return jsonb_build_object('kind', 'doc_not_found'); end if;
  perform 1 from public.document_versions
    where id = p_version_id and document_id = p_document_id and deleted_at is null;
  if not found then return jsonb_build_object('kind', 'version_not_found'); end if;
  select id into v_next from public.document_versions
    where document_id = p_document_id and id <> p_version_id and deleted_at is null
    order by version_number desc nulls last, created_at desc nulls last, id
    limit 1;
  if v_next is null then return jsonb_build_object('kind', 'only_version'); end if;
  if v_current = p_version_id then
    v_current := v_next;
    update public.documents set current_version_id = v_current, updated_at = now()
      where id = p_document_id;
  end if;
  update public.document_versions set storage_path = null, pdf_storage_path = null,
    deleted_at = v_deleted_at, deleted_by = p_actor_id
    where id = p_version_id and document_id = p_document_id;
  return jsonb_build_object('deleted_version_id', p_version_id,
    'current_version_id', v_current, 'deleted_at', v_deleted_at);
end;
$$;
revoke all on function public.delete_document_version(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_document_version(uuid, uuid, uuid) to service_role;

create or replace function public.create_document_versions(p_versions jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  result jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_versions) <> 'array' or jsonb_array_length(p_versions) > 500 then
    raise exception 'invalid_version_batch' using errcode = '22023';
  end if;
  -- Consistent lock order prevents overlapping batches from deadlocking.
  perform 1 from public.documents
    where id in (select (value->>'document_id')::uuid from jsonb_array_elements(p_versions))
    order by id for update;
  for item in select value from jsonb_array_elements(p_versions) loop
    result := result || jsonb_build_array(public.create_document_version(
      (item->>'document_id')::uuid, item - 'document_id', true));
  end loop;
  return result;
end;
$$;
revoke all on function public.create_document_versions(jsonb) from public, anon, authenticated;
grant execute on function public.create_document_versions(jsonb) to service_role;

create or replace function public.activate_document_version(p_document_id uuid, p_version_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.documents where id = p_document_id for update;
  if not found then return false; end if;
  perform 1 from public.document_versions
    where id = p_version_id and document_id = p_document_id and deleted_at is null;
  if not found then return false; end if;
  update public.documents set current_version_id = p_version_id, updated_at = now()
    where id = p_document_id;
  return true;
end;
$$;
revoke all on function public.activate_document_version(uuid, uuid) from public, anon, authenticated;
grant execute on function public.activate_document_version(uuid, uuid) to service_role;


-- Kind-scoped claim scan: the document.cleanup handler coalesces its pending
-- siblings into one pass instead of draining them a poll batch at a time.
create index if not exists db_jobs_pending_kind_idx
  on public.db_jobs (kind, run_at)
  where status = 'pending';

-- Cleanup intents survive stale claims and old workers rejecting a new kind
-- during migration-before-code rollout. Both poll and Redis claim paths revive
-- failed cleanup rows; ordinary jobs retain their finite attempt budgets.
-- Revival is gated on run_at and pushes run_at forward on every claim, so a
-- runner that cannot execute the kind backs off instead of hot-looping.
--
-- The 2-argument signature is dropped rather than overloaded: Postgres cannot
-- resolve claim_db_jobs(5, 600) when both a 2-arg and a 3-arg (defaulted)
-- candidate exist.
drop function if exists public.claim_db_jobs(integer, integer);
create or replace function public.claim_db_jobs(
  p_limit integer default 5,
  p_stale_seconds integer default 600,
  p_kind text default null
)
returns setof public.db_jobs
language sql set search_path = ''
as $$
  with abandoned as (
    update public.db_jobs
       set status = 'failed',
           finished_at = now(),
           last_error = coalesce(
             last_error,
             'abandoned: worker died mid-run and attempts are exhausted'
           )
     where status = 'running'
       and claimed_at < now() - make_interval(secs => p_stale_seconds)
       and attempts >= max_attempts
       and kind not in ('storage.cleanup', 'document.cleanup')
    returning id
  ), candidates as (
    -- One arm per way a row can be claimable, each read in run_at order
    -- from its own partial index and stopped after p_limit unlocked rows,
    -- then merged. A single OR of the three conditions could use no index
    -- order, so every tick read and sorted every due row. Arms are disjoint
    -- (by status, and by whether p_kind is given; that test is a one-time
    -- filter). Each arm may lock up to p_limit rows it then does not claim;
    -- those stay locked only until this statement's transaction ends.
    select arms.id from (
      select * from (select id,run_at from public.db_jobs
        where p_kind is null and status = 'pending' and run_at <= now()
        order by run_at limit p_limit for update skip locked) pending_any
      union all
      select * from (select id,run_at from public.db_jobs
        where kind = p_kind and status = 'pending' and run_at <= now()
        order by run_at limit p_limit for update skip locked) pending_kind
      -- Cleanup intents are retried forever, but politely: a revived
      -- `failed` row waits for its own run_at like everything else.
      union all
      select * from (select id,run_at from public.db_jobs
        where status = 'failed'
          and kind in ('storage.cleanup', 'document.cleanup')
          and run_at <= now()
          and (p_kind is null or kind = p_kind)
        order by run_at limit p_limit for update skip locked) failed_cleanup
      union all
      select * from (select id,run_at from public.db_jobs
        where status = 'running'
          and claimed_at < now() - make_interval(secs => p_stale_seconds)
          and (
            attempts < max_attempts
            or kind in ('storage.cleanup', 'document.cleanup')
          )
          and (p_kind is null or kind = p_kind)
        order by run_at limit p_limit for update skip locked) stale_running
    ) arms
    order by arms.run_at
    limit p_limit
  )
  update public.db_jobs j
     set status = 'running',
         claimed_at = now(),
         finished_at = null,
         attempts = case
           when j.kind in ('storage.cleanup', 'document.cleanup')
             then least(j.attempts::bigint + 1, 2147483647)::integer
           else j.attempts + 1
         end,
         max_attempts = case
           when j.kind in ('storage.cleanup', 'document.cleanup')
             then 2147483647
           else j.max_attempts
         end,
         -- Back the revived row off before running it, so a claimant that
         -- fails the row back to `failed` (an old runner rejecting an unknown
         -- kind) cannot re-enter this branch on the next tick.
         run_at = case
           when j.status = 'failed'
             and j.kind in ('storage.cleanup', 'document.cleanup')
             then now() + least(
               interval '10 minutes',
               make_interval(secs => 30 * least(j.attempts::bigint + 1, 20))
             )
           else j.run_at
         end,
         dedupe_key = case
           when j.status = 'failed'
             and j.kind in ('storage.cleanup', 'document.cleanup')
             then null
           else j.dedupe_key
         end
   -- Primary-key probes for the few claimed ids. A join to the CTE is
   -- planned without knowing p_limit and hash-joined the whole table.
   where j.id = any (array(select id from candidates))
  returning j.*;
$$;
revoke all on function public.claim_db_jobs(integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.claim_db_jobs(integer, integer, text)
  to service_role;

-- Claim ONE job by id — the Redis-delivery path (transactional-outbox
-- pattern). When Redis is configured, enqueue also adds a BullMQ "delivery"
-- job carrying this row's id so pickup is instant; the worker still claims
-- through Postgres via this function, so a duplicate delivery (BullMQ retry,
-- poller backstop racing the delivery) can never double-run the job: the
-- second claimer matches zero rows. Same stale-running recovery as the batch
-- claim, including its attempt budget: a job that kills its worker must not be
-- redelivered forever. Terminally failing a spent stale row is left to the
-- batch claim above, which every deployment runs (as the delivery mechanism
-- without Redis, as the lost-delivery backstop with it).
create or replace function public.claim_db_job(
  p_id uuid,
  p_stale_seconds integer default 600
)
returns setof public.db_jobs
language sql set search_path = ''
as $$
  update public.db_jobs j
     set status = 'running',
         claimed_at = now(),
         finished_at = null,
         attempts = case
           when j.kind in ('storage.cleanup', 'document.cleanup')
             then least(j.attempts::bigint + 1, 2147483647)::integer
           else j.attempts + 1
         end,
         max_attempts = case
           when j.kind in ('storage.cleanup', 'document.cleanup')
             then 2147483647
           else j.max_attempts
         end,
         run_at = case
           when j.status = 'failed'
             and j.kind in ('storage.cleanup', 'document.cleanup')
             then now() + least(
               interval '10 minutes',
               make_interval(secs => 30 * least(j.attempts::bigint + 1, 20))
             )
           else j.run_at
         end,
         dedupe_key = case
           when j.status = 'failed'
             and j.kind in ('storage.cleanup', 'document.cleanup')
             then null
           else j.dedupe_key
         end
   where j.id = p_id
     and ((j.status = 'pending' and j.run_at <= now())
       or (j.status = 'failed'
           and j.kind in ('storage.cleanup', 'document.cleanup')
           and j.run_at <= now())
       or (j.status = 'running'
           and j.claimed_at < now() - make_interval(secs => p_stale_seconds)
           and (
             j.attempts < j.max_attempts
             or j.kind in ('storage.cleanup', 'document.cleanup')
           )))
  returning j.*;
$$;
revoke all on function public.claim_db_job(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.claim_db_job(uuid, integer)
  to service_role;

drop index if exists public.db_jobs_failed_cleanup_run_at_idx;
create index db_jobs_failed_cleanup_run_at_idx
  on public.db_jobs(run_at)
  where status = 'failed'
    and kind in ('storage.cleanup', 'document.cleanup');

-- Rollout probe. Returns 1 only when every lifecycle RPC the documents module
-- calls exists; 0 when the document-lifecycle migration has not been applied.
-- A missing function makes the RPC itself unresolvable (PostgREST PGRST202),
-- which the backend treats the same way — see lib/dbq/lifecycleGuard.ts.
create or replace function public.document_lifecycle_version()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    -- 20260914_01: the five lifecycle RPCs. Without them every upload,
    -- version and edit fails and deletes orphan their objects.
    when (
      select count(distinct p.proname)
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in (
           'create_document_version',
           'create_document_versions',
           'activate_document_version',
           'delete_document_version',
           'queue_document_version_cleanup'
         )
    ) <> 5 then 0
    -- 20260916_01: the upload retry marker. Code that stamps it against a
    -- database without the column fails every new-document upload, so the
    -- guard has to count it as part of the contract.
    when not exists (
      select 1
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname = 'upload_session_files'
         and a.attname = 'document_created_at'
         and a.attnum > 0
         and not a.attisdropped
    ) then 1
    else 2
  end;
$$;
revoke all on function public.document_lifecycle_version()
  from public, anon, authenticated;
grant execute on function public.document_lifecycle_version() to service_role;

-- Reference checks for the cleanup worker, as RPCs so the key list travels in
-- the POST body. The previous `in(...)` filters put up to 500 storage paths in
-- the request URL; the deployment gateway answered 414 (Request-URI Too
-- Large) at about 100 ordinary paths, so a coalesced cleanup run failed
-- before deleting anything and every retry rebuilt the same oversized batch.
create or replace function public.document_cleanup_referenced_keys(p_keys text[])
returns table(key text)
language sql
stable
security definer
set search_path = ''
as $$
  select v.storage_path
    from public.document_versions v
   where v.deleted_at is null
     and v.storage_path = any(p_keys)
  union
  select v.pdf_storage_path
    from public.document_versions v
   where v.deleted_at is null
     and v.pdf_storage_path = any(p_keys);
$$;
revoke all on function public.document_cleanup_referenced_keys(text[])
  from public, anon, authenticated;
grant execute on function public.document_cleanup_referenced_keys(text[])
  to service_role;

create or replace function public.document_cache_writer_active(p_version_ids text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.db_jobs j
     where j.kind = 'document.precompute_text'
       and j.status = 'running'
       and (j.payload->>'versionId') = any(p_version_ids)
  );
$$;
revoke all on function public.document_cache_writer_active(text[])
  from public, anon, authenticated;
grant execute on function public.document_cache_writer_active(text[])
  to service_role;

-- 2026-09-21: Native Google Drive integration.
--
-- First-party Drive tools that call the GA Drive REST API directly with a
-- per-user OAuth token — no dependency on Google's preview-gated MCP server.
-- One token row per user (connecting again overwrites). The short-lived
-- OAuth state rows for the PKCE flow live in google_workspace_oauth_states
-- as provider 'google-drive' (merged on 2026-10-01). The token table is
-- service-role only: RLS is enabled with no user policies, so only the
-- backend (service key) can read the encrypted tokens.

CREATE TABLE IF NOT EXISTS public.user_google_drive_tokens (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- One grant per person per workspace: an organization, or null for
  -- Personal (20261022_01).
  org_id uuid,
  encrypted_access_token text,
  access_token_iv text,
  access_token_tag text,
  encrypted_refresh_token text,
  refresh_token_iv text,
  refresh_token_tag text,
  scope text,
  expires_at timestamptz,
  enabled boolean NOT NULL DEFAULT true,
  grant_id uuid NOT NULL DEFAULT gen_random_uuid(),
  require_write_approval boolean NOT NULL DEFAULT false,
  read_only boolean NOT NULL DEFAULT false,
  disabled_tools text[] NOT NULL DEFAULT '{}',
  -- The Google account this connection signed in as; display only.
  account_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_google_drive_tokens_pkey PRIMARY KEY (id),
  CONSTRAINT user_google_drive_tokens_workspace_key
    UNIQUE NULLS NOT DISTINCT (user_id, org_id),
  CONSTRAINT user_google_drive_tokens_workspace_member_fkey
    FOREIGN KEY (org_id, user_id)
    REFERENCES public.org_members(org_id, user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_google_drive_tokens_org
  ON public.user_google_drive_tokens(org_id) WHERE org_id IS NOT NULL;

ALTER TABLE public.user_google_drive_tokens ENABLE ROW LEVEL SECURITY;

-- This table is created after the "Direct client grant hardening" section
-- above ran, so its per-table revokes and its one-shot
-- `grant ... on all tables in schema public to service_role` never saw it.
-- Repeat both statements here explicitly, following the same pattern as the
-- MCP OAuth tables: browser roles get nothing (the backend fronts all
-- access), service_role gets the data privileges the backend needs.
revoke all on public.user_google_drive_tokens from anon, authenticated;

grant select, insert, update, delete
  on public.user_google_drive_tokens
  to service_role;

-- Serialize connection replacement/disconnect on the owning auth row. State is
-- consumed in the same transaction as the token write: cancelled, expired or
-- replayed callbacks cannot recreate a connection after disconnect.
create or replace function public.complete_google_drive_oauth(p_state_hash text, p_tokens jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_org_id uuid;
begin
  select user_id into v_user_id from public.google_workspace_oauth_states
    where state_hash = p_state_hash and provider = 'google-drive';
  if not found then return false; end if;
  perform 1 from auth.users where id = v_user_id for update;
  if not found then return false; end if;
  -- The workspace the sign-in was started in.
  delete from public.google_workspace_oauth_states
    where state_hash = p_state_hash and provider = 'google-drive'
      and user_id = v_user_id and expires_at > now()
    returning org_id into v_org_id;
  if not found then return false; end if;
  insert into public.user_google_drive_tokens (
    user_id, org_id, account_email, encrypted_access_token, access_token_iv, access_token_tag,
    encrypted_refresh_token, refresh_token_iv, refresh_token_tag, scope, expires_at
  ) values (
    v_user_id, v_org_id, p_tokens->>'account_email', p_tokens->>'encrypted_access_token',
    p_tokens->>'access_token_iv', p_tokens->>'access_token_tag',
    p_tokens->>'encrypted_refresh_token', p_tokens->>'refresh_token_iv',
    p_tokens->>'refresh_token_tag', p_tokens->>'scope',
    (p_tokens->>'expires_at')::timestamptz
  ) on conflict (user_id, org_id) do update set
    grant_id = gen_random_uuid(),
    account_email = excluded.account_email,
    encrypted_access_token = excluded.encrypted_access_token,
    access_token_iv = excluded.access_token_iv, access_token_tag = excluded.access_token_tag,
    encrypted_refresh_token = excluded.encrypted_refresh_token,
    refresh_token_iv = excluded.refresh_token_iv, refresh_token_tag = excluded.refresh_token_tag,
    scope = excluded.scope, expires_at = excluded.expires_at, updated_at = now();
  return true;
end;
$$;
revoke all on function public.complete_google_drive_oauth(text, jsonb) from public, anon, authenticated;
grant execute on function public.complete_google_drive_oauth(text, jsonb) to service_role;

create or replace function public.disconnect_google_drive(p_user_id uuid, p_org_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_token jsonb;
begin
  perform 1 from auth.users where id = p_user_id for update;
  if not found then return null; end if;
  delete from public.google_workspace_oauth_states
    where user_id = p_user_id and provider = 'google-drive'
      and org_id is not distinct from p_org_id;
  delete from public.user_google_drive_tokens
    where user_id = p_user_id and org_id is not distinct from p_org_id
    returning to_jsonb(user_google_drive_tokens) into v_token;
  return v_token;
end;
$$;
revoke all on function public.disconnect_google_drive(uuid, uuid) from public, anon, authenticated;
grant execute on function public.disconnect_google_drive(uuid, uuid) to service_role;
-- Migration date: 2026-09-22
-- Independent Gmail/Calendar grants. Connector settings survive reconnects.
create table if not exists public.user_google_workspace_tokens (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- An organization, or null for Personal (20261022_01).
  org_id uuid,
  provider text not null check (provider in ('gmail', 'google-calendar')),
  grant_id uuid not null default gen_random_uuid(),
  account_email text not null, account_id text not null,
  encrypted_access_token text not null, access_token_iv text not null, access_token_tag text not null,
  encrypted_refresh_token text not null, refresh_token_iv text not null, refresh_token_tag text not null,
  scope text not null, expires_at timestamptz not null,
  write_enabled boolean not null default false,
  enabled boolean not null default true,
  require_write_approval boolean not null default false,
  read_only boolean not null default false,
  disabled_tools text[] not null default '{}',
  constraint user_google_workspace_tokens_pkey primary key (id),
  constraint user_google_workspace_tokens_workspace_key
    unique nulls not distinct (user_id, org_id, provider),
  constraint user_google_workspace_tokens_workspace_member_fkey
    foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);
create index if not exists idx_user_google_workspace_tokens_org
  on public.user_google_workspace_tokens(org_id) where org_id is not null;
create table if not exists public.google_workspace_oauth_states (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The workspace the sign-in was started in; the callback completes its grant.
  org_id uuid,
  -- Every Google connection's pending OAuth sign-ins, including Drive's.
  provider text not null check (provider in ('gmail', 'google-calendar', 'google-drive')),
  state_hash text not null unique,
  encrypted_state_config text not null, state_config_iv text not null, state_config_tag text not null,
  expires_at timestamptz not null,
  constraint google_workspace_oauth_states_workspace_member_fkey
    foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);
create index if not exists google_workspace_states_owner on public.google_workspace_oauth_states(user_id, provider);
alter table public.user_google_workspace_tokens enable row level security;
alter table public.google_workspace_oauth_states enable row level security;
revoke all on public.user_google_workspace_tokens, public.google_workspace_oauth_states from public, anon, authenticated;
grant select, insert, update, delete on public.user_google_workspace_tokens, public.google_workspace_oauth_states to service_role;

create or replace function public.complete_google_workspace_oauth(p_state_hash text, p_provider text, p_tokens jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_state public.google_workspace_oauth_states;
begin
  select * into v_state from public.google_workspace_oauth_states where state_hash = p_state_hash and provider = p_provider;
  if not found then return false; end if;
  perform 1 from auth.users where id = v_state.user_id for update;
  if not found then return false; end if;
  delete from public.google_workspace_oauth_states where state_hash = p_state_hash and provider = p_provider and expires_at > now() returning * into v_state;
  if not found then return false; end if;
  insert into public.user_google_workspace_tokens(user_id, org_id, provider, account_email, account_id, encrypted_access_token, access_token_iv, access_token_tag, encrypted_refresh_token, refresh_token_iv, refresh_token_tag, scope, expires_at, write_enabled)
  values (v_state.user_id, v_state.org_id, p_provider, p_tokens->>'account_email', p_tokens->>'account_id', p_tokens->>'encrypted_access_token', p_tokens->>'access_token_iv', p_tokens->>'access_token_tag', p_tokens->>'encrypted_refresh_token', p_tokens->>'refresh_token_iv', p_tokens->>'refresh_token_tag', p_tokens->>'scope', (p_tokens->>'expires_at')::timestamptz, coalesce((p_tokens->>'write_enabled')::boolean, false))
  on conflict (user_id, org_id, provider) do update set
    grant_id = gen_random_uuid(), account_email = excluded.account_email, account_id = excluded.account_id, encrypted_access_token = excluded.encrypted_access_token,
    access_token_iv = excluded.access_token_iv, access_token_tag = excluded.access_token_tag,
    encrypted_refresh_token = excluded.encrypted_refresh_token, refresh_token_iv = excluded.refresh_token_iv, refresh_token_tag = excluded.refresh_token_tag,
    scope = excluded.scope, expires_at = excluded.expires_at, write_enabled = excluded.write_enabled;
  return true;
end;
$$;

create or replace function public.disconnect_google_workspace(p_user_id uuid, p_provider text, p_org_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from auth.users where id = p_user_id for update;
  if not found then return; end if;
  delete from public.google_workspace_oauth_states
    where user_id = p_user_id and provider = p_provider
      and org_id is not distinct from p_org_id;
  delete from public.user_google_workspace_tokens
    where user_id = p_user_id and provider = p_provider
      and org_id is not distinct from p_org_id;
end;
$$;

revoke all on function public.complete_google_workspace_oauth(text,text,jsonb), public.disconnect_google_workspace(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.complete_google_workspace_oauth(text,text,jsonb), public.disconnect_google_workspace(uuid,text,uuid) to service_role;

-- CourtListener: the switch and the person's own token, per workspace
-- (20261022_01). An organization's own token stays in org_api_keys and is
-- laid over the member's when it has one. Replaces
-- user_profiles.legal_research_us and the 'courtlistener' row of
-- user_api_keys, which are no longer read or written.
create table if not exists public.user_courtlistener_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid,
  enabled boolean not null default true,
  -- The person's own API token for this workspace, encrypted like
  -- user_api_keys. Null when they have not saved one.
  encrypted_key text,
  iv text,
  auth_tag text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_courtlistener_connections_key_check check (
    (encrypted_key is null) = (iv is null) and (iv is null) = (auth_tag is null)
  ),
  constraint user_courtlistener_connections_workspace_key
    unique nulls not distinct (user_id, org_id),
  constraint user_courtlistener_connections_workspace_member_fkey
    foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);

create index if not exists idx_user_courtlistener_connections_org
  on public.user_courtlistener_connections(org_id) where org_id is not null;

alter table public.user_courtlistener_connections enable row level security;
revoke all on public.user_courtlistener_connections from public, anon, authenticated;
grant select, insert, update, delete
  on public.user_courtlistener_connections
  to service_role;


-- Organization departure recovery and expiry.





create or replace function public.assign_org_departure_item(p_org_id uuid,p_kind text,p_item_id uuid,p_to_user_id uuid,p_actor_id uuid)
returns void language plpgsql set search_path = public as $$
declare target_email text; target_role text; visibility text;
begin
  select m.role,p.email into target_role,target_email from public.org_members m
    join public.user_profiles p on p.user_id=m.user_id where m.org_id=p_org_id and m.user_id=p_to_user_id;
  if not found then raise exception 'Choose a current organization member' using errcode='23514'; end if;
  if p_kind='project' then
    select p.visibility into visibility from public.projects p where p.id=p_item_id and p.org_id=p_org_id;
    if target_role<>'owner' or visibility<>'organization' then
      insert into public.project_org_access_overrides(project_id,org_id,user_id,role,assigned_by)
      values(p_item_id,p_org_id,p_to_user_id,'owner',p_actor_id)
      on conflict(project_id,user_id) do update set role='owner',assigned_by=excluded.assigned_by,updated_at=now();
    end if;
  elsif p_kind='workflow' then
    select w.visibility into visibility from public.workflows w where w.id=p_item_id and w.org_id=p_org_id;
    if target_role<>'owner' or visibility<>'organization' then
      insert into public.workflow_org_access_overrides(workflow_id,org_id,user_id,role,assigned_by)
      values(p_item_id,p_org_id,p_to_user_id,'owner',p_actor_id)
      on conflict(workflow_id,user_id) do update set role='owner',assigned_by=excluded.assigned_by,updated_at=now();
    end if;
  elsif p_kind='chat' then
    insert into public.chat_access_grants(chat_id,email,role,created_by) values(p_item_id,lower(target_email),'owner',p_actor_id)
    on conflict(chat_id,email) do update set role='owner',updated_at=now();
  elsif p_kind='tabular_review' then
    insert into public.tabular_review_access_grants(tabular_review_id,email,role,created_by) values(p_item_id,lower(target_email),'owner',p_actor_id)
    on conflict(tabular_review_id,email) do update set role='owner',updated_at=now();
  elsif p_kind='document' then
    update public.documents set user_id=p_to_user_id,library_folder_id=null where id=p_item_id and org_id=p_org_id;
  else raise exception 'Unknown item kind' using errcode='23514'; end if;
end;
$$;





-- Both API removal and account erasure call this. Recheck roles while holding
-- the same organization lock that serializes last-owner changes.
create or replace function public.remove_org_member(p_org_id uuid,p_user_id uuid,p_actor_id uuid,p_successor_id uuid default null)
returns void language plpgsql set search_path = public as $$
declare actor_role text; target_role text;
begin
  perform 1 from public.organizations where id=p_org_id and kind='team' for update;
  if not found then raise exception 'Organization not found' using errcode='P0002'; end if;
  select role into actor_role from public.org_members where org_id=p_org_id and user_id=p_actor_id;
  select role into target_role from public.org_members where org_id=p_org_id and user_id=p_user_id;
  if actor_role is null or target_role is null then raise exception 'Member not found' using errcode='P0002'; end if;
  if p_actor_id<>p_user_id and not (actor_role='owner' or (actor_role='admin' and target_role='member')) then
    raise exception 'Cannot remove this member' using errcode='42501'; end if;
  if target_role='owner' and not exists(select 1 from public.org_members where org_id=p_org_id and role='owner' and user_id<>p_user_id) then
    raise exception 'An organization must keep at least one owner' using errcode='23514'; end if;
  if p_successor_id is not null and (p_successor_id=p_user_id or not exists (
    select 1 from public.org_members where org_id=p_org_id and user_id=p_successor_id
  )) then raise exception 'Choose another current organization member' using errcode='23514'; end if;
  perform set_config('northwrit.departure_successor',coalesce(p_successor_id::text,''),true);
  perform set_config('northwrit.departure_actor',p_actor_id::text,true);
  delete from public.org_members where org_id=p_org_id and user_id=p_user_id;
  perform set_config('northwrit.departure_successor','',true);
  perform set_config('northwrit.departure_actor','',true);
end;
$$;

create or replace function public.prepare_account_org_departures(p_user_id uuid)
returns void language plpgsql set search_path = public as $$
declare membership record;
begin
  -- Lock all organizations in a fixed order before changing any of them.
  perform o.id from public.organizations o join public.org_members m on m.org_id=o.id
    where m.user_id=p_user_id and o.kind='team' order by o.id for update of o;
  for membership in select m.org_id from public.org_members m join public.organizations o on o.id=m.org_id
    where m.user_id=p_user_id and o.kind='team' order by m.org_id loop
    perform public.remove_org_member(membership.org_id,p_user_id,p_user_id,null);
  end loop;
end;
$$;

create or replace function public.request_account_deletion(p_user_id uuid,p_user_email text)
returns uuid language plpgsql set search_path = public as $$
declare job_id uuid;
begin
  perform 1 from public.user_profiles where user_id=p_user_id for update;
  perform public.prepare_account_org_departures(p_user_id);
  insert into public.db_jobs(kind,payload,dedupe_key,max_attempts)
    values('account.delete',jsonb_build_object('userId',p_user_id,'userEmail',p_user_email),'account.delete:'||p_user_id,20)
    on conflict(dedupe_key) where dedupe_key is not null and status in ('pending','running') do update set dedupe_key=excluded.dedupe_key
    returning id into job_id;
  update public.user_profiles set account_deletion_requested_at=coalesce(account_deletion_requested_at,now()) where user_id=p_user_id;
  return job_id;
end;
$$;














create or replace function public.org_archive_deleted_item()
returns trigger language plpgsql set search_path = public as $$
begin
  delete from public.org_departure_archives where kind=TG_ARGV[0] and item_id=old.id;
  return old;
end;
$$;

drop trigger if exists org_archive_cleanup on public.projects;
create trigger org_archive_cleanup after delete on public.projects for each row execute function public.org_archive_deleted_item('project');

drop trigger if exists org_archive_cleanup on public.workflows;
create trigger org_archive_cleanup after delete on public.workflows for each row execute function public.org_archive_deleted_item('workflow');

drop trigger if exists org_archive_cleanup on public.chats;
create trigger org_archive_cleanup after delete on public.chats for each row execute function public.org_archive_deleted_item('chat');

drop trigger if exists org_archive_cleanup on public.tabular_reviews;
create trigger org_archive_cleanup after delete on public.tabular_reviews for each row execute function public.org_archive_deleted_item('tabular_review');

drop trigger if exists org_archive_cleanup on public.documents;
create trigger org_archive_cleanup after delete on public.documents for each row execute function public.org_archive_deleted_item('document');


create or replace function public.resolve_org_departure_archive(p_org_id uuid,p_archive_id uuid,p_actor_id uuid,p_successor_id uuid default null,p_delete boolean default false)
returns void language plpgsql set search_path = public as $$
declare archived public.org_departure_archives; item_table text; dependent record;
begin
  perform 1 from public.organizations where id=p_org_id for update;
  if not exists(select 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id and role='owner') then
    raise exception 'Only organization owners can manage archived work' using errcode='42501'; end if;
  select * into archived from public.org_departure_archives where id=p_archive_id and org_id=p_org_id for update;
  if not found then raise exception 'Archived item not found' using errcode='P0002'; end if;
  if not p_delete and archived.expires_at<=now() then raise exception 'The recovery period has ended' using errcode='23514'; end if;
  item_table:=case archived.kind when 'project' then 'projects' when 'workflow' then 'workflows' when 'chat' then 'chats'
    when 'tabular_review' then 'tabular_reviews' else 'documents' end;
  if p_delete then
    execute format('delete from public.%I where id=$1 and org_id=$2',item_table) using archived.item_id,p_org_id;
  else
    if p_successor_id is null or not exists(select 1 from public.org_members where org_id=p_org_id and user_id=p_successor_id) then
      raise exception 'Choose a current organization member' using errcode='23514'; end if;
    -- Restore library dependencies alongside their conversation/review.
    for dependent in select a.id from public.org_departure_archives a
      join public.org_item_document_ids(archived.kind,archived.item_id) d on d.document_id=a.item_id
      where a.org_id=p_org_id and a.kind='document' and a.expires_at>now() loop
      perform public.resolve_org_departure_archive(p_org_id,dependent.id,p_actor_id,p_successor_id,false);
    end loop;
    execute format('update public.%I set archived_at=null where id=$1 and org_id=$2',item_table) using archived.item_id,p_org_id;
    perform public.assign_org_departure_item(p_org_id,archived.kind,archived.item_id,p_successor_id,p_actor_id);
  end if;
  delete from public.org_departure_archives where id=archived.id;
  insert into public.org_departure_events(org_id,actor_id,action,detail) values(p_org_id,p_actor_id,
    case when p_delete then 'item.deleted' else 'item.recovered' end,
    jsonb_build_object('kind',archived.kind,'item_id',archived.item_id,'assigned_to',p_successor_id));
end;
$$;

create or replace function public.expire_org_departure_archives(p_limit integer default 100)
returns integer language plpgsql set search_path = public as $$
declare archived record; item_table text; deleted integer:=0;
begin
  for archived in select * from public.org_departure_archives where expires_at<=now()
    order by expires_at,id limit greatest(1,least(p_limit,1000)) for update skip locked loop
    item_table:=case archived.kind when 'project' then 'projects' when 'workflow' then 'workflows' when 'chat' then 'chats'
      when 'tabular_review' then 'tabular_reviews' else 'documents' end;
    execute format('delete from public.%I where id=$1 and org_id=$2 and archived_at is not null',item_table) using archived.item_id,archived.org_id;
    delete from public.org_departure_archives where id=archived.id;
    insert into public.org_departure_events(org_id,action,detail) values(archived.org_id,'item.expired',
      jsonb_build_object('kind',archived.kind,'item_id',archived.item_id));
    deleted:=deleted+1;
  end loop;
  return deleted;
end;
$$;

revoke all on function public.org_default_departure_successor(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.org_default_departure_successor(uuid,uuid[]) to service_role;

revoke all on function public.org_item_document_ids(text,uuid) from public,anon,authenticated;
grant execute on function public.org_item_document_ids(text,uuid) to service_role;

revoke all on function public.org_members_departure_items(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.org_members_departure_items(uuid,uuid[]) to service_role;

revoke all on function public.org_member_sole_owned_items(uuid,uuid) from public,anon,authenticated;
grant execute on function public.org_member_sole_owned_items(uuid,uuid) to service_role;

revoke all on function public.org_member_private_standalone(uuid,uuid) from public,anon,authenticated;
grant execute on function public.org_member_private_standalone(uuid,uuid) to service_role;

revoke all on function public.assign_org_departure_item(uuid,text,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assign_org_departure_item(uuid,text,uuid,uuid,uuid) to service_role;

revoke all on function public.assign_org_member_items(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assign_org_member_items(uuid,uuid,uuid,uuid) to service_role;

revoke all on function public.cleanup_removed_org_member_overrides() from public,anon,authenticated;
grant execute on function public.cleanup_removed_org_member_overrides() to service_role;

revoke all on function public.remove_org_member(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.remove_org_member(uuid,uuid,uuid,uuid) to service_role;

revoke all on function public.prepare_account_org_departures(uuid) from public,anon,authenticated;
grant execute on function public.prepare_account_org_departures(uuid) to service_role;

revoke all on function public.request_account_deletion(uuid,text) from public,anon,authenticated;
grant execute on function public.request_account_deletion(uuid,text) to service_role;

revoke all on function public.project_access_role(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.project_access_role(uuid,uuid,uuid,text,text) to service_role;

revoke all on function public.workflow_access_role(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.workflow_access_role(uuid,uuid,uuid,text,text) to service_role;

revoke all on function public.chat_access_role(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.chat_access_role(uuid,uuid,uuid,uuid,text,text) to service_role;

revoke all on function public.review_access_role(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.review_access_role(uuid,uuid,uuid,uuid,text,text) to service_role;

revoke all on function public.validate_direct_access_scope() from public,anon,authenticated;
grant execute on function public.validate_direct_access_scope() to service_role;

revoke all on function public.validate_org_access_override() from public,anon,authenticated;
grant execute on function public.validate_org_access_override() to service_role;

revoke all on function public.org_archive_deleted_item() from public,anon,authenticated;
grant execute on function public.org_archive_deleted_item() to service_role;

revoke all on function public.resolve_org_departure_archive(uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.resolve_org_departure_archive(uuid,uuid,uuid,uuid,boolean) to service_role;

revoke all on function public.expire_org_departure_archives(integer) from public,anon,authenticated;
grant execute on function public.expire_org_departure_archives(integer) to service_role;





create or replace function public.list_org_departure_archives(p_org_id uuid,p_actor_id uuid,p_limit integer default 51,p_offset integer default 0)
returns setof public.org_departure_archives language sql stable set search_path = public as $$
  select a.* from public.org_departure_archives a
  where a.org_id=p_org_id and a.expires_at>now()
    and exists(select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=p_actor_id and m.role='owner')
  order by a.archived_at,a.id limit greatest(1,least(p_limit,101)) offset greatest(0,p_offset);
$$;
revoke all on function public.list_org_departure_archives(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.list_org_departure_archives(uuid,uuid,integer,integer) to service_role;

-- The archive as the Departed members view lists it: every unexpired item
-- with whose it was and what a project or workflow holds, in one read that
-- rechecks the caller is an owner. A deleted account leaves no profile, so
-- its name and email come back null.
create or replace function public.list_org_departure_work(p_org_id uuid,p_actor_id uuid,p_limit integer default 2001)
returns table(id uuid,kind text,item_id uuid,title text,archived_at timestamptz,expires_at timestamptz,
  former_user_id uuid,former_display_name text,former_email text,documents integer,chats integer,tabular_reviews integer)
language sql stable set search_path = public as $$
  select a.id,a.kind,a.item_id,a.title,a.archived_at,a.expires_at,a.former_user_id,p.display_name,p.email,
    case a.kind when 'project' then (select count(*)::integer from public.documents d where d.project_id=a.item_id)
      when 'workflow' then (select count(*)::integer from public.documents d where d.workflow_id=a.item_id) end,
    case when a.kind='project' then (select count(*)::integer from public.chats c where c.project_id=a.item_id) end,
    case when a.kind='project' then (select count(*)::integer from public.tabular_reviews r where r.project_id=a.item_id) end
  from public.org_departure_archives a
  left join public.user_profiles p on p.user_id=a.former_user_id
  where a.org_id=p_org_id and a.expires_at>now()
    and exists(select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=p_actor_id and m.role='owner')
  order by a.expires_at,a.archived_at,a.id limit greatest(1,least(p_limit,5001));
$$;
revoke all on function public.list_org_departure_work(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.list_org_departure_work(uuid,uuid,integer) to service_role;

-- ---------------------------------------------------------------------------
-- Migration ledger (backend/migrations/20261009_03_schema_migrations.sql)
-- ---------------------------------------------------------------------------
-- One row per file in backend/migrations/ that this database has applied;
-- backend/scripts/migrate.sh reads it to find pending migrations. A fresh
-- install already contains every migration below, so it records them all,
-- without checksums because none was run as a file.
--
-- Adding a migration? Add its filename to this list in the same change:
-- backend/src/__tests__/migrationLedger.test.ts fails until you do, and a
-- missing name makes every fresh install re-run that migration on its first
-- `migrate.sh up`.
create table if not exists public.schema_migrations (
  filename text primary key,
  checksum text,
  applied_at timestamptz not null default now()
);

alter table public.schema_migrations enable row level security;
revoke all on public.schema_migrations from anon, authenticated, service_role;

-- Migration date: 2026-10-14
-- Organization audit attribution and a recoverable, owner-controlled lifecycle.
alter table public.organizations add column if not exists deleted_at timestamptz;
alter table public.organizations add column if not exists purge_after timestamptz;
alter table public.organizations drop constraint if exists organizations_deletion_window;
alter table public.organizations add constraint organizations_deletion_window check (
  (deleted_at is null and purge_after is null) or
  (kind = 'team' and deleted_at is not null and purge_after is not null and purge_after > deleted_at)
);
create index if not exists organizations_purge_due on public.organizations(purge_after) where deleted_at is not null;

-- Attribution survives content and organization deletion. It is deliberately
-- not a foreign key: audit records describe historical resources too.
alter table public.audit_events add column if not exists org_id uuid;
create index if not exists audit_events_org_created on public.audit_events(org_id, created_at desc, id);
alter table public.audit_events alter column user_id drop not null;
alter table public.audit_events drop constraint if exists audit_events_user_id_fkey;
alter table public.audit_events add constraint audit_events_user_id_fkey foreign key(user_id) references auth.users(id) on delete set null;

create or replace function public.audit_event_org()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.action like 'org.%' and new.surface is null then new.surface := 'organization'; end if;
  if new.org_id is not null then return new; end if;
  if new.detail->>'org_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    new.org_id := (new.detail->>'org_id')::uuid;
  end if;
  if new.org_id is null and new.project_id is not null then
    select org_id into new.org_id from public.projects where id=new.project_id;
  end if;
  if new.org_id is null and new.chat_id is not null then
    select coalesce(c.org_id,p.org_id) into new.org_id from public.chats c
      left join public.projects p on p.id=c.project_id where c.id=new.chat_id;
  end if;
  if new.org_id is null and new.review_id is not null then
    select coalesce(v.org_id,p.org_id) into new.org_id from public.tabular_reviews v
      left join public.projects p on p.id=v.project_id where v.id=new.review_id;
  end if;
  if new.org_id is null and new.document_id is not null then
    select coalesce(d.org_id,p.org_id,w.org_id) into new.org_id from public.documents d
      left join public.projects p on p.id=d.project_id
      left join public.workflows w on w.id=d.workflow_id where d.id=new.document_id;
  end if;
  return new;
end;
$$;
drop trigger if exists audit_event_org on public.audit_events;
create trigger audit_event_org before insert or update of org_id on public.audit_events
  for each row execute function public.audit_event_org();
-- Only backfill provable associations. Never infer from a user's current org.
update public.audit_events set org_id=org_id where org_id is null;

create or replace function public.org_is_active(p_org_id uuid)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select p_org_id is null or exists(select 1 from public.organizations where id=p_org_id and deleted_at is null);
$$;

-- Serialize lifecycle actions and new organization-owned writes. This also
-- closes invitation acceptance and content creation races with deletion.
create or replace function public.require_active_organization()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op='UPDATE' and old.org_id is not null then
    perform 1 from public.organizations where id=old.org_id and deleted_at is null for share;
    if not found then raise exception 'Organization is unavailable' using errcode='23514'; end if;
  end if;
  if new.org_id is not null then
    perform 1 from public.organizations where id=new.org_id and deleted_at is null for share;
    if not found then raise exception 'Organization is unavailable' using errcode='23514'; end if;
  end if;
  return new;
end;
$$;
do $$ declare t text; begin
  foreach t in array array['org_members','org_invitations','projects','workflows','documents','chats','tabular_reviews','memory_files'] loop
    execute format('drop trigger if exists require_active_organization on public.%I',t);
    execute format('create trigger require_active_organization before insert or update of org_id on public.%I for each row execute function public.require_active_organization()',t);
  end loop;
end $$;

create or replace function public.soft_delete_organization(p_org_id uuid,p_actor_id uuid)
returns void language plpgsql set search_path = public, pg_temp as $$
declare org public.organizations; actor_role text;
begin
  select * into org from public.organizations where id=p_org_id and kind='team' for update;
  if not found then raise exception 'Organization not found' using errcode='P0002'; end if;
  select role into actor_role from public.org_members where org_id=p_org_id and user_id=p_actor_id;
  if actor_role is null then raise exception 'Organization not found' using errcode='P0002'; end if;
  if actor_role <> 'owner' then raise exception 'Only owners can delete organizations' using errcode='42501'; end if;
  if org.deleted_at is not null then return; end if;
  update public.organizations set deleted_at=now(),purge_after=now()+interval '30 days',updated_at=now() where id=p_org_id;
  insert into public.audit_events(user_id,user_email,org_id,action,title,surface,detail)
    values(p_actor_id,(select email from public.user_profiles where user_id=p_actor_id),p_org_id,'org.deleted',org.name,'organization',jsonb_build_object('purge_after',now()+interval '30 days'));
end;
$$;

create or replace function public.restore_organization(p_org_id uuid,p_actor_id uuid)
returns void language plpgsql set search_path = public, pg_temp as $$
declare org public.organizations; actor_role text;
begin
  select * into org from public.organizations where id=p_org_id and kind='team' for update;
  if not found then raise exception 'Organization not found' using errcode='P0002'; end if;
  select role into actor_role from public.org_members where org_id=p_org_id and user_id=p_actor_id;
  if actor_role is null then raise exception 'Organization not found' using errcode='P0002'; end if;
  if actor_role <> 'owner' then raise exception 'Only owners can restore organizations' using errcode='42501'; end if;
  if org.deleted_at is null then return; end if;
  if org.purge_after <= now() then raise exception 'Recovery period has ended' using errcode='23514'; end if;
  update public.organizations set deleted_at=null,purge_after=null,updated_at=now() where id=p_org_id;
  insert into public.audit_events(user_id,user_email,org_id,action,title,surface)
    values(p_actor_id,(select email from public.user_profiles where user_id=p_actor_id),p_org_id,'org.restored',org.name,'organization');
end;
$$;

-- One transaction per bounded sweep, with the same lock as restore. Document
-- version deletion triggers enqueue durable storage cleanup in this transaction.
create or replace function public.purge_expired_organizations(p_limit integer default 10)
returns integer language plpgsql set search_path = public, pg_temp as $$
declare org record; purged integer := 0;
begin
  for org in select id,name from public.organizations where purge_after<=now()
    order by purge_after,id limit greatest(1,least(p_limit,100)) for update skip locked loop
    delete from public.projects where org_id=org.id;
    delete from public.workflows where org_id=org.id;
    delete from public.documents where org_id=org.id;
    delete from public.tabular_reviews where org_id=org.id;
    delete from public.chats where org_id=org.id;
    delete from public.memory_files where org_id=org.id;
    insert into public.audit_events(org_id,action,title,surface) values(org.id,'org.purged',org.name,'organization');
    delete from public.organizations where id=org.id;
    purged := purged+1;
  end loop;
  return purged;
end;
$$;

-- The ordinary membership API hides deleted organizations; recovery is the
-- sole exception and explicitly requires a retained owner membership.
create or replace view public.active_org_members with (security_invoker=true) as
  select m.* from public.org_members m join public.organizations o on o.id=m.org_id where o.deleted_at is null;
revoke all on public.active_org_members from public,anon,authenticated;
grant select on public.active_org_members to service_role;

create or replace function public.project_access_role(
  p_project_id uuid,
  p_project_user_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when not public.org_is_active(p_org_id) then null
    when exists(select 1 from public.projects where id=p_project_id and archived_at is not null) then null
    when p_org_id is not null then (
      select case
        when p_project_user_id::text = p_user_id then 'owner'
        -- An organization owner owns what is public, and what has no Owner
        -- left. A private item with an Owner is not theirs unless shared.
        when m.role = 'owner' and (
          (
            select project.visibility from public.projects project
            where project.id = p_project_id
          ) = 'organization'
          or public.project_is_ownerless(
            p_project_id, p_project_user_id, p_org_id
          )
        ) then 'owner'
        when o.role = 'deny' then null
        when o.role in ('owner', 'editor', 'viewer') then o.role
        when (
          select project.visibility from public.projects project
          where project.id = p_project_id
        ) = 'organization' then 'editor'
        else null
      end
      from public.org_members m
      left join public.project_org_access_overrides o
        on o.project_id = p_project_id
       and o.org_id = p_org_id
       and o.user_id = m.user_id
      where m.org_id = p_org_id and m.user_id::text = p_user_id
    )
    when p_project_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.project_access_grants g
      where g.project_id = p_project_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end;
$$;

create or replace function public.workflow_access_role(
  p_workflow_id uuid,
  p_workflow_user_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when not public.org_is_active(p_org_id) then null
    when exists(select 1 from public.workflows where id=p_workflow_id and archived_at is not null) then null
    when p_org_id is not null then (
      select case
        when p_workflow_user_id::text = p_user_id then 'owner'
        -- As for projects: public, or left without an Owner.
        when m.role = 'owner' and (
          (
            select workflow.visibility from public.workflows workflow
            where workflow.id = p_workflow_id
          ) = 'organization'
          or public.workflow_is_ownerless(
            p_workflow_id, p_workflow_user_id, p_org_id
          )
        ) then 'owner'
        when o.role = 'deny' then null
        when o.role in ('owner', 'editor', 'viewer') then o.role
        when (
          select workflow.visibility from public.workflows workflow
          where workflow.id = p_workflow_id
        ) = 'organization' then 'editor'
        else null
      end
      from public.org_members m
      left join public.workflow_org_access_overrides o
        on o.workflow_id = p_workflow_id
       and o.org_id = p_org_id
       and o.user_id = m.user_id
      where m.org_id = p_org_id and m.user_id::text = p_user_id
    )
    when p_workflow_user_id::text = p_user_id then 'owner'
    else (
      -- BOTH sides lowered. get_workflows_overview lists a share with
      -- lower() on both, so a legacy mixed-case row listed for its recipient
      -- and then 404'd the moment they opened it (and re-sharing produced a
      -- second row rather than updating the first). The 02 migration
      -- normalizes the stored values and adds a lowercase CHECK; this stays
      -- symmetrical with the overview regardless.
      select s.role from public.workflow_shares s
      where s.workflow_id = p_workflow_id
        and coalesce(p_user_email, '') <> ''
        and lower(s.shared_with_email) = lower(p_user_email)
      limit 1
    )
  end;
$$;

create or replace function public.standalone_org_access_role(
  p_org_id uuid,
  p_creator_id uuid,
  p_user_id text,
  p_grant_role text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when not public.org_is_active(p_org_id) then null
    when not exists (
      select 1 from public.org_members m
      where m.org_id = p_org_id and m.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
    ) then null
    when p_creator_id::text = p_user_id then 'owner'
    else p_grant_role
  end;
$$;

create or replace function public.chat_access_role(
  p_chat_id uuid,
  p_chat_user_id uuid,
  p_project_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when not public.org_is_active(p_org_id) then null
    when exists(select 1 from public.chats where id=p_chat_id and archived_at is not null) then null
    when p_project_id is not null then (
      select public.project_access_role(
        p.id, p.user_id, p.org_id, p_user_id, p_user_email
      ) from public.projects p where p.id = p_project_id
    )
    when public.org_is_team(p_org_id) then public.standalone_org_access_role(
      p_org_id,
      p_chat_user_id,
      p_user_id,
      (
        select g.role from public.chat_access_grants g
        where g.chat_id = p_chat_id
          and coalesce(p_user_email, '') <> ''
          and g.email = lower(p_user_email)
        limit 1
      )
    )
    when p_chat_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.chat_access_grants g
      where g.chat_id = p_chat_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end;
$$;

create or replace function public.review_access_role(
  p_review_id uuid,
  p_review_user_id uuid,
  p_project_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when not public.org_is_active(p_org_id) then null
    when exists(select 1 from public.tabular_reviews where id=p_review_id and archived_at is not null) then null
    when p_project_id is not null then (
      select public.project_access_role(
        p.id, p.user_id, p.org_id, p_user_id, p_user_email
      ) from public.projects p where p.id = p_project_id
    )
    when public.org_is_team(p_org_id) then public.standalone_org_access_role(
      p_org_id,
      p_review_user_id,
      p_user_id,
      (
        select g.role from public.tabular_review_access_grants g
        where g.tabular_review_id = p_review_id
          and coalesce(p_user_email, '') <> ''
          and g.email = lower(p_user_email)
        limit 1
      )
    )
    when p_review_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.tabular_review_access_grants g
      where g.tabular_review_id = p_review_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end;
$$;

create or replace function public.ensure_user_memory_file(
  p_user_id uuid,
  p_org_id uuid
)
returns setof public.memory_files
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_org_id is not null and not exists (
    select 1 from public.active_org_members member
    where member.org_id = p_org_id and member.user_id = p_user_id
  ) then
    return;
  end if;
  if not exists (
    select 1 from public.memory_files file
    where file.scope = 'user'
      and file.user_id = p_user_id
      and file.org_id is not distinct from p_org_id
  ) then
    insert into public.memory_files(scope, user_id, org_id, enabled)
    values (
      'user',
      p_user_id,
      p_org_id,
      coalesce((
        select personal.enabled from public.memory_files personal
        where personal.scope = 'user'
          and personal.user_id = p_user_id
          and personal.org_id is null
      ), true)
    )
    on conflict do nothing;
  end if;
  return query
    select file.* from public.memory_files file
    where file.scope = 'user'
      and file.user_id = p_user_id
      and file.org_id is not distinct from p_org_id;
end;
$$;

create or replace function public.memory_source_allows_app_memory(
  p_surface text,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_project_id uuid
)
returns boolean
language sql
-- Re-read grants after the caller's project-row lock wait. A stable function
-- could retain the statement's older snapshot while a concurrent share wins.
volatile
security definer
set search_path = public, pg_temp
as $$
  -- App memory is private to one user, so it may only learn from a
  -- conversation nobody else can read. That is a property of the
  -- conversation itself (its owner, organization, and direct grants) and,
  -- when it lives in a project, of the project too. The read path in the
  -- routes applies the same three tests before showing app memory.
  --
  -- A chat started on its own in a team organization's workspace is private
  -- to its author too, and learns into that author's memory FOR THAT
  -- WORKSPACE (memory_source_org_id says which). A chat in an organization's
  -- project is the project's, and never learns into anybody's own memory.
  select case
    when p_surface = 'word' then p_project_id is null
    when p_surface = 'chat' then
      exists (
        select 1
        from public.chats chat
        where chat.id = p_conversation_id
          and chat.user_id = p_actor_user_id
          and (
            not public.org_is_team(chat.org_id)
            or (
              chat.project_id is null
              and exists (
                select 1 from public.active_org_members member
                where member.org_id = chat.org_id
                  and member.user_id = p_actor_user_id
              )
            )
          )
          and not exists (
            select 1
            from public.chat_access_grants grant_row
            where grant_row.chat_id = chat.id
          )
      )
      and (
        p_project_id is null
        or public.memory_project_is_private(p_project_id)
      )
    when p_surface = 'tabular' then
      p_project_id is not null
      and exists (
        select 1
        from public.tabular_review_chats chat
        join public.tabular_reviews review on review.id = chat.review_id
        where chat.id = p_conversation_id
          and review.user_id = p_actor_user_id
          and review.org_id is null
          and not exists (
            select 1
            from public.tabular_review_access_grants grant_row
            where grant_row.tabular_review_id = review.id
          )
      )
      and public.memory_project_is_private(p_project_id)
    else false
  end;
$$;

create or replace function public.prepare_account_org_departures(p_user_id uuid)
returns void language plpgsql set search_path = public as $$
declare membership record;
begin
  -- Lock all organizations in a fixed order before changing any of them.
  perform o.id from public.organizations o join public.org_members m on m.org_id=o.id
    where m.user_id=p_user_id and o.kind='team' and o.deleted_at is null order by o.id for update of o;
  for membership in select m.org_id from public.org_members m join public.organizations o on o.id=m.org_id
    where m.user_id=p_user_id and o.kind='team' and o.deleted_at is null order by m.org_id loop
    perform public.remove_org_member(membership.org_id,p_user_id,p_user_id,null);
  end loop;
end;
$$;

create or replace function public.audit_org_departure()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  insert into public.audit_events(org_id,user_id,action,surface,detail)
    values(new.org_id,new.actor_id,'org.departure.'||new.action,'organization',new.detail);
  return new;
end;
$$;
drop trigger if exists audit_org_departure on public.org_departure_events;
create trigger audit_org_departure after insert on public.org_departure_events for each row execute function public.audit_org_departure();
revoke all on function public.audit_event_org(),public.org_is_active(uuid),public.require_active_organization(),
 public.soft_delete_organization(uuid,uuid),public.restore_organization(uuid,uuid),public.purge_expired_organizations(integer),public.audit_org_departure()
 from public,anon,authenticated;
grant execute on function public.audit_event_org(),public.org_is_active(uuid),public.require_active_organization(),
 public.soft_delete_organization(uuid,uuid),public.restore_organization(uuid,uuid),public.purge_expired_organizations(integer),public.audit_org_departure()
 to service_role;

create or replace function public.cleanup_removed_org_member_overrides()
returns trigger language plpgsql set search_path = public as $$
declare item record; successor uuid; actor uuid; item_table text; item_title text;
declare snapshot jsonb;
begin
  perform 1 from public.organizations where id=old.org_id for update;
  if not found or not public.org_is_active(old.org_id) then return old; end if;
  if public.org_is_team(old.org_id) then
    successor:=coalesce(nullif(current_setting('northwrit.departure_successor',true),'')::uuid,
      public.org_default_departure_successor(old.org_id,array[old.user_id]));
    actor:=coalesce(nullif(current_setting('northwrit.departure_actor',true),'')::uuid,successor);
    -- Sharing writes lock their parent. Lock roots before classifying them.
    perform id from public.projects where org_id=old.org_id order by id for update;
    perform id from public.workflows where org_id=old.org_id order by id for update;
    perform id from public.chats where org_id=old.org_id order by id for update;
    perform id from public.tabular_reviews where org_id=old.org_id order by id for update;
    perform id from public.documents where org_id=old.org_id order by id for update;
    select coalesce(jsonb_agg(to_jsonb(i)),'[]') into snapshot
      from public.org_members_departure_items(old.org_id,array[old.user_id]) i;
    for item in select * from jsonb_to_recordset(snapshot) as x(kind text,item_id uuid,title text,disposition text) loop
      if item.disposition='transfer' then
        if successor is null or successor=old.user_id then
          raise exception 'An organization must keep at least one owner' using errcode='23514';
        end if;
        perform public.assign_org_departure_item(old.org_id,item.kind,item.item_id,successor,actor);
      else
        item_table:=case item.kind when 'project' then 'projects' when 'workflow' then 'workflows'
          when 'chat' then 'chats' when 'tabular_review' then 'tabular_reviews' else 'documents' end;
        if item.kind='document' then
          select coalesce(v.filename,'Untitled document') into item_title from public.documents d
            left join public.document_versions v on v.id=d.current_version_id where d.id=item.item_id;
        else
          execute format('select coalesce(%I, ''Untitled'') from public.%I where id=$1',
            case when item.kind='project' then 'name' else 'title' end,item_table) into item_title using item.item_id;
        end if;
        insert into public.org_departure_archives(org_id,kind,item_id,former_user_id,title)
          values(old.org_id,item.kind,item.item_id,old.user_id,item_title) on conflict(kind,item_id) do nothing;
        -- Null creator prevents a re-invited member reclaiming archived work.
        execute format('update public.%I set archived_at=now(),user_id=null where id=$1',item_table) using item.item_id;
        if item.kind='chat' then delete from public.chat_access_grants where chat_id=item.item_id;
        elsif item.kind='tabular_review' then delete from public.tabular_review_access_grants where tabular_review_id=item.item_id;
        end if;
      end if;
      insert into public.org_departure_events(org_id,actor_id,action,detail) values(old.org_id,actor,
        case when item.disposition='transfer' then 'item.transferred' else 'item.archived' end,
        jsonb_build_object('kind',item.kind,'item_id',item.item_id,'assigned_to',case when item.disposition='transfer' then successor end));
    end loop;
    insert into public.org_departure_events(org_id,actor_id,action,detail)
      values(old.org_id,actor,'member.departed',jsonb_build_object('transferred',
        (select count(*) from jsonb_array_elements(snapshot) x where x->>'disposition'='transfer'),
        'archived',(select count(*) from jsonb_array_elements(snapshot) x where x->>'disposition'='archive')));
  end if;
  if public.org_is_team(old.org_id) then
    update public.projects set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.workflows set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.chats set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.tabular_reviews set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.documents set user_id=null where org_id=old.org_id and user_id=old.user_id;
  end if;
  delete from public.project_org_access_overrides where org_id=old.org_id and user_id=old.user_id;
  delete from public.workflow_org_access_overrides where org_id=old.org_id and user_id=old.user_id;
  delete from public.chat_access_grants g using public.chats c,public.user_profiles p
    where g.chat_id=c.id and c.org_id=old.org_id and p.user_id=old.user_id and g.email=lower(p.email);
  delete from public.tabular_review_access_grants g using public.tabular_reviews r,public.user_profiles p
    where g.tabular_review_id=r.id and r.org_id=old.org_id and p.user_id=old.user_id and g.email=lower(p.email);
  return old;
end;
$$;

-- Administration can inspect activity without acquiring access to private
-- content. Redact inaccessible titles/details/links BEFORE search/sort/export,
-- so filters cannot be used to guess a colleague's private prompt or title.
create or replace function public.organization_audit_events(p_org_id uuid,p_actor_id uuid,p_actor_email text)
returns setof public.audit_events language sql stable set search_path = public, pg_temp as $$
  with scoped as (
    select a.*, (
      a.action like 'org.%' or a.user_id=p_actor_id
      or public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email) is not null
      or public.chat_access_role(c.id,c.user_id,c.project_id,c.org_id,p_actor_id::text,p_actor_email) is not null
      or public.review_access_role(v.id,v.user_id,v.project_id,v.org_id,p_actor_id::text,p_actor_email) is not null
      or (d.id is not null and (
        public.project_access_role(dp.id,dp.user_id,dp.org_id,p_actor_id::text,p_actor_email) is not null
        or public.workflow_access_role(w.id,w.user_id,w.org_id,p_actor_id::text,p_actor_email) is not null
        or (d.project_id is null and d.workflow_id is null and d.user_id=p_actor_id and d.archived_at is null)
      ))
    ) as can_view
    from public.audit_events a
    left join public.projects p on p.id=a.project_id
    left join public.chats c on c.id=a.chat_id
    left join public.tabular_reviews v on v.id=a.review_id
    left join public.documents d on d.id=a.document_id
    left join public.projects dp on dp.id=d.project_id
    left join public.workflows w on w.id=d.workflow_id
    where a.org_id=p_org_id and exists(
      select 1 from public.active_org_members m where m.org_id=p_org_id and m.user_id=p_actor_id and m.role in ('owner','admin')
    )
  )
  select (jsonb_populate_record(null::public.audit_events, (to_jsonb(s)-'can_view') ||
    case when s.can_view then '{}'::jsonb else jsonb_build_object(
      'title',null,'detail',null,'project_id',null,'chat_id',null,'review_id',null,'document_id',null
    ) end)).* from scoped s;
$$;
revoke all on function public.organization_audit_events(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.organization_audit_events(uuid,uuid,text) to service_role;

-- Migration date: 2026-10-14
-- Administrative standing is separate from ordinary content sharing.
alter table public.org_members add column if not exists can_access_private_content boolean not null default false;
alter table public.org_members drop constraint if exists org_members_private_content_admin;
alter table public.org_members add constraint org_members_private_content_admin
  check (not can_access_private_content or role='admin');

create table if not exists public.org_private_content_access (
  org_id uuid not null,
  user_id uuid not null,
  kind text not null check(kind in ('project','workflow','chat','tabular_review','document')),
  item_id uuid not null,
  opened_at timestamptz not null default now(),
  primary key(org_id,user_id,kind,item_id),
  foreign key(org_id,user_id) references public.org_members(org_id,user_id) on delete cascade
);
alter table public.org_private_content_access enable row level security;
revoke all on public.org_private_content_access from public,anon,authenticated;
grant select,insert,update,delete on public.org_private_content_access to service_role;

create or replace function public.can_access_org_private_content(p_org_id uuid,p_user_id uuid)
returns boolean language sql stable set search_path=public,pg_temp as $$
  select exists(select 1 from public.org_members m join public.organizations o on o.id=m.org_id
    where m.org_id=p_org_id and m.user_id=p_user_id and o.kind='team' and o.deleted_at is null
      and (m.role='owner' or (m.role='admin' and m.can_access_private_content)));
$$;

-- Only active, current organization items can be accessed. No personal rows,
-- archived rows, or cross-organization references enter this catalog.
create or replace function public.org_private_content_items(p_org_id uuid)
returns table(kind text,item_id uuid,title text,user_id uuid) language sql stable set search_path=public,pg_temp as $$
  select 'project',id,name,user_id from public.projects
    where org_id=p_org_id and archived_at is null and visibility='private'
  union all select 'workflow',id,title,user_id from public.workflows
    where org_id=p_org_id and archived_at is null and visibility='private'
  union all select 'chat',id,title,user_id from public.chats
    where org_id=p_org_id and archived_at is null and project_id is null
  union all select 'tabular_review',id,title,user_id from public.tabular_reviews
    where org_id=p_org_id and archived_at is null and project_id is null
  union all select 'document',d.id,coalesce(v.filename,'Untitled document'),d.user_id
    from public.documents d left join public.document_versions v on v.id=d.current_version_id and v.deleted_at is null
    where d.org_id=p_org_id and d.archived_at is null and d.project_id is null and d.workflow_id is null;
$$;

create or replace function public.org_private_access_role(p_org_id uuid,p_kind text,p_item_id uuid,p_user_id text)
returns text language sql stable set search_path=public,pg_temp as $$
  select 'viewer'::text where exists (
    select 1 from public.org_private_content_access a
    join public.org_private_content_items(p_org_id) item on item.kind=a.kind and item.item_id=a.item_id
    where a.org_id=p_org_id and a.user_id::text=p_user_id and a.kind=p_kind and a.item_id=p_item_id
      and public.can_access_org_private_content(p_org_id,a.user_id)
  );
$$;

-- Reading a private chat/review includes its referenced files, but only files
-- still in this organization. It does not grant access to a personal upload.
create or replace function public.org_private_document_access(p_org_id uuid,p_document_id uuid,p_user_id text)
returns boolean language sql stable set search_path=public,pg_temp as $$
  select exists(select 1 from public.documents d where d.id=p_document_id and d.org_id=p_org_id
    and d.archived_at is null and (
      public.org_private_access_role(p_org_id,'document',d.id,p_user_id) is not null
      or exists(select 1 from public.org_private_content_access a
        join public.org_private_content_items(p_org_id) item on item.kind=a.kind and item.item_id=a.item_id
        join public.org_item_document_ids(a.kind,a.item_id) attached on attached.document_id=d.id
        where a.org_id=p_org_id and a.user_id::text=p_user_id
          and public.can_access_org_private_content(p_org_id,a.user_id))
    ));
$$;

create or replace function public.set_org_private_content_permission(p_org_id uuid,p_actor_id uuid,p_target_id uuid,p_enabled boolean)
returns void language plpgsql set search_path=public,pg_temp as $$
declare target_email text;
begin
  perform 1 from public.organizations where id=p_org_id and kind='team' and deleted_at is null for update;
  if not found then raise exception 'Organization not found' using errcode='P0002'; end if;
  perform 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id and role='owner' for update;
  if not found then raise exception 'Owner required' using errcode='42501'; end if;
  perform 1 from public.org_members where org_id=p_org_id and user_id=p_target_id and role='admin' for update;
  if not found then raise exception 'Choose an organization admin' using errcode='23514'; end if;
  if p_enabled is null then raise exception 'Choose a permission' using errcode='23514'; end if;
  update public.org_members set can_access_private_content=p_enabled,updated_at=now()
    where org_id=p_org_id and user_id=p_target_id;
  select email into target_email from public.user_profiles where user_id=p_target_id;
  insert into public.audit_events(org_id,user_id,action,title,surface,detail)
    values(p_org_id,p_actor_id,'org.private_content.permission_changed',target_email,'organization',
      jsonb_build_object('target_user_id',p_target_id,'enabled',p_enabled));
end;
$$;

create or replace function public.open_org_private_content(p_org_id uuid,p_actor_id uuid,p_kind text,p_item_id uuid)
returns void language plpgsql set search_path=public,pg_temp as $$
declare item_title text;
begin
  perform 1 from public.organizations where id=p_org_id and kind='team' and deleted_at is null for update;
  if not found then raise exception 'Organization not found' using errcode='P0002'; end if;
  perform 1 from public.org_members where org_id=p_org_id and user_id=p_actor_id for update;
  if not public.can_access_org_private_content(p_org_id,p_actor_id) then
    raise exception 'Private content permission required' using errcode='42501';
  end if;
  select title into item_title from public.org_private_content_items(p_org_id) where kind=p_kind and item_id=p_item_id;
  if not found then raise exception 'Item not found' using errcode='P0002'; end if;
  insert into public.org_private_content_access(org_id,user_id,kind,item_id) values(p_org_id,p_actor_id,p_kind,p_item_id)
    on conflict(org_id,user_id,kind,item_id) do update set opened_at=now();
  -- Grant and audit entry commit together. An audit failure denies access.
  insert into public.audit_events(org_id,user_id,action,title,surface,detail)
    values(p_org_id,p_actor_id,'org.private_content.opened',left(item_title,300),'organization',
      jsonb_build_object('kind',p_kind,'item_id',p_item_id,'access','viewer'));
end;
$$;

create or replace function public.close_org_private_content(p_org_id uuid,p_actor_id uuid,p_kind text,p_item_id uuid)
returns void language plpgsql set search_path=public,pg_temp as $$
begin
  delete from public.org_private_content_access where org_id=p_org_id and user_id=p_actor_id and kind=p_kind and item_id=p_item_id;
  if found then
    insert into public.audit_events(org_id,user_id,action,surface,detail)
      values(p_org_id,p_actor_id,'org.private_content.closed','organization',jsonb_build_object('kind',p_kind,'item_id',p_item_id));
  end if;
end;
$$;

create or replace function public.list_org_private_content(p_org_id uuid,p_actor_id uuid,p_limit integer default 50,p_offset integer default 0,p_search text default '')
returns table(kind text,item_id uuid,title text,user_id uuid,display_name text,email text,has_access boolean)
language plpgsql stable set search_path=public,pg_temp as $$
declare page_end bigint := greatest(0,p_offset)::bigint+greatest(1,least(p_limit,101));
begin
  if not public.can_access_org_private_content(p_org_id,p_actor_id) then
    raise exception 'Private content permission required' using errcode='42501';
  end if;
  -- The catalogue of org_private_content_items, one arm per kind. The page
  -- is ordered by (lower(title), kind, item_id) and kind is constant within
  -- an arm, so the page can only contain each arm's first offset+limit rows
  -- in (lower(title), id) order: each arm stops there (index order for
  -- projects, workflows, chats and reviews) and only those are sorted.
  return query select item.kind,item.item_id,item.title,item.user_id,profile.display_name,profile.email,
    exists(select 1 from public.org_private_content_access a where a.org_id=p_org_id and a.user_id=p_actor_id and a.kind=item.kind and a.item_id=item.item_id)
    from (
      select * from (select 'project'::text kind,p.id item_id,p.name title,p.user_id
        from public.projects p
        where p.org_id=p_org_id and p.archived_at is null and p.visibility='private' and p.user_id is distinct from p_actor_id
          and (p_search='' or position(lower(p_search) in lower(coalesce(p.name,'')))>0)
        order by lower(p.name) nulls last,p.id limit page_end) project_page
      union all
      select * from (select 'workflow'::text kind,w.id item_id,w.title title,w.user_id
        from public.workflows w
        where w.org_id=p_org_id and w.archived_at is null and w.visibility='private' and w.user_id is distinct from p_actor_id
          and (p_search='' or position(lower(p_search) in lower(coalesce(w.title,'')))>0)
        order by lower(w.title) nulls last,w.id limit page_end) workflow_page
      union all
      select * from (select 'chat'::text kind,c.id item_id,c.title title,c.user_id
        from public.chats c
        where c.org_id=p_org_id and c.archived_at is null and c.project_id is null and c.user_id is distinct from p_actor_id
          and (p_search='' or position(lower(p_search) in lower(coalesce(c.title,'')))>0)
        order by lower(c.title) nulls last,c.id limit page_end) chat_page
      union all
      select * from (select 'tabular_review'::text kind,r.id item_id,r.title title,r.user_id
        from public.tabular_reviews r
        where r.org_id=p_org_id and r.archived_at is null and r.project_id is null and r.user_id is distinct from p_actor_id
          and (p_search='' or position(lower(p_search) in lower(coalesce(r.title,'')))>0)
        order by lower(r.title) nulls last,r.id limit page_end) tabular_review_page
      union all
      select * from (select 'document'::text kind,d.id item_id,coalesce(v.filename,'Untitled document') title,d.user_id
        from public.documents d left join public.document_versions v on v.id=d.current_version_id and v.deleted_at is null
        where d.org_id=p_org_id and d.archived_at is null and d.project_id is null and d.workflow_id is null and d.user_id is distinct from p_actor_id
          and (p_search='' or position(lower(p_search) in lower(coalesce(coalesce(v.filename,'Untitled document'),'')))>0)
        order by lower(coalesce(v.filename,'Untitled document')) nulls last,d.id limit page_end) document_page
    ) item left join public.user_profiles profile on profile.user_id=item.user_id
    order by lower(item.title) nulls last,item.kind,item.item_id
    limit greatest(1,least(p_limit,101)) offset greatest(0,p_offset);
end;
$$;

-- Removal, demotion and revocation erase explicit access rather than letting
-- old grants reappear when a member is promoted or re-enabled later.
create or replace function public.revoke_org_private_content_on_membership_change()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.role is distinct from old.role or (old.can_access_private_content and not new.can_access_private_content) then
    delete from public.org_private_content_access where org_id=old.org_id and user_id=old.user_id;
  end if;
  if new.role<>'admin' or new.role is distinct from old.role then new.can_access_private_content:=false; end if;
  return new;
end;
$$;
drop trigger if exists revoke_org_private_content_on_membership_change on public.org_members;
create trigger revoke_org_private_content_on_membership_change before update on public.org_members
  for each row execute function public.revoke_org_private_content_on_membership_change();

create or replace function public.clear_org_private_item_access()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if tg_op='DELETE' or new.org_id is distinct from old.org_id or new.user_id is distinct from old.user_id or new.archived_at is distinct from old.archived_at then
    delete from public.org_private_content_access where kind=tg_argv[0] and item_id=old.id;
  end if;
  return coalesce(new,old);
end;
$$;
do $$ declare item record; begin
  for item in select * from (values('projects','project'),('workflows','workflow'),('chats','chat'),('tabular_reviews','tabular_review'),('documents','document')) as items(table_name,kind) loop
    execute format('drop trigger if exists clear_org_private_item_access on public.%I',item.table_name);
    execute format('create trigger clear_org_private_item_access after update or delete on public.%I for each row execute function public.clear_org_private_item_access(%L)',item.table_name,item.kind);
  end loop;
end; $$;

-- These actor-parameterized functions are server-only, like the ordinary
-- access-role functions. Browser JWTs never get an impersonation primitive.
revoke all on function public.can_access_org_private_content(uuid,uuid),public.org_private_content_items(uuid),public.org_private_access_role(uuid,text,uuid,text),public.org_private_document_access(uuid,uuid,text),public.set_org_private_content_permission(uuid,uuid,uuid,boolean),public.open_org_private_content(uuid,uuid,text,uuid),public.close_org_private_content(uuid,uuid,text,uuid),public.list_org_private_content(uuid,uuid,integer,integer,text) from public,anon,authenticated;
grant execute on function public.can_access_org_private_content(uuid,uuid),public.org_private_content_items(uuid),public.org_private_access_role(uuid,text,uuid,text),public.org_private_document_access(uuid,uuid,text),public.set_org_private_content_permission(uuid,uuid,uuid,boolean),public.open_org_private_content(uuid,uuid,text,uuid),public.close_org_private_content(uuid,uuid,text,uuid),public.list_org_private_content(uuid,uuid,integer,integer,text) to service_role;

-- Batched equivalents for directory and export authorization; page past the
-- REST row limit without losing grants. Each read rechecks current permission.
create or replace function public.list_org_private_content_access(p_org_ids uuid[],p_user_id text,p_offset integer default 0)
returns table(kind text,item_id uuid) language sql stable set search_path=public,pg_temp as $$
  select a.kind,a.item_id from public.org_private_content_access a
    join lateral public.org_private_content_items(a.org_id) item on item.kind=a.kind and item.item_id=a.item_id
    where a.org_id=any(p_org_ids) and a.user_id::text=p_user_id
      and public.can_access_org_private_content(a.org_id,a.user_id)
    order by a.org_id,a.kind,a.item_id limit 500 offset greatest(0,p_offset);
$$;
revoke all on function public.list_org_private_content_access(uuid[],text,integer) from public,anon,authenticated;
grant execute on function public.list_org_private_content_access(uuid[],text,integer) to service_role;

create or replace function public.clear_org_private_access_on_deletion()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.deleted_at is distinct from old.deleted_at then
    delete from public.org_private_content_access where org_id=old.id;
  end if;
  return new;
end;
$$;
drop trigger if exists clear_org_private_access_on_deletion on public.organizations;
create trigger clear_org_private_access_on_deletion after update of deleted_at on public.organizations
  for each row execute function public.clear_org_private_access_on_deletion();

create or replace function public.project_access_role(
  p_project_id uuid,
  p_project_user_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select coalesce((case
    when not public.org_is_active(p_org_id) then null
    when exists(select 1 from public.projects where id=p_project_id and archived_at is not null) then null
    when p_org_id is not null then (
      select case
        when p_project_user_id::text = p_user_id then 'owner'
        -- An organization owner owns what is public, and what has no Owner
        -- left. A private item with an Owner is not theirs unless shared.
        when m.role = 'owner' and (
          (
            select project.visibility from public.projects project
            where project.id = p_project_id
          ) = 'organization'
          or public.project_is_ownerless(
            p_project_id, p_project_user_id, p_org_id
          )
        ) then 'owner'
        when o.role = 'deny' then null
        when o.role in ('owner', 'editor', 'viewer') then o.role
        when (
          select project.visibility from public.projects project
          where project.id = p_project_id
        ) = 'organization' then 'editor'
        else null
      end
      from public.org_members m
      left join public.project_org_access_overrides o
        on o.project_id = p_project_id
       and o.org_id = p_org_id
       and o.user_id = m.user_id
      where m.org_id = p_org_id and m.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
    )
    when p_project_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.project_access_grants g
      where g.project_id = p_project_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end), public.org_private_access_role(p_org_id,'project',p_project_id,p_user_id));
$$;

create or replace function public.workflow_access_role(
  p_workflow_id uuid,
  p_workflow_user_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select coalesce((case
    when not public.org_is_active(p_org_id) then null
    when exists(select 1 from public.workflows where id=p_workflow_id and archived_at is not null) then null
    when p_org_id is not null then (
      select case
        when p_workflow_user_id::text = p_user_id then 'owner'
        -- As for projects: public, or left without an Owner.
        when m.role = 'owner' and (
          (
            select workflow.visibility from public.workflows workflow
            where workflow.id = p_workflow_id
          ) = 'organization'
          or public.workflow_is_ownerless(
            p_workflow_id, p_workflow_user_id, p_org_id
          )
        ) then 'owner'
        when o.role = 'deny' then null
        when o.role in ('owner', 'editor', 'viewer') then o.role
        when (
          select workflow.visibility from public.workflows workflow
          where workflow.id = p_workflow_id
        ) = 'organization' then 'editor'
        else null
      end
      from public.org_members m
      left join public.workflow_org_access_overrides o
        on o.workflow_id = p_workflow_id
       and o.org_id = p_org_id
       and o.user_id = m.user_id
      where m.org_id = p_org_id and m.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
    )
    when p_workflow_user_id::text = p_user_id then 'owner'
    else (
      -- BOTH sides lowered. get_workflows_overview lists a share with
      -- lower() on both, so a legacy mixed-case row listed for its recipient
      -- and then 404'd the moment they opened it (and re-sharing produced a
      -- second row rather than updating the first). The 02 migration
      -- normalizes the stored values and adds a lowercase CHECK; this stays
      -- symmetrical with the overview regardless.
      select s.role from public.workflow_shares s
      where s.workflow_id = p_workflow_id
        and coalesce(p_user_email, '') <> ''
        and lower(s.shared_with_email) = lower(p_user_email)
      limit 1
    )
  end), public.org_private_access_role(p_org_id,'workflow',p_workflow_id,p_user_id));
$$;

create or replace function public.chat_access_role(
  p_chat_id uuid,
  p_chat_user_id uuid,
  p_project_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select coalesce((case
    when not public.org_is_active(p_org_id) then null
    when exists(select 1 from public.chats where id=p_chat_id and archived_at is not null) then null
    when p_project_id is not null then (
      select public.project_access_role(
        p.id, p.user_id, p.org_id, p_user_id, p_user_email
      ) from public.projects p where p.id = p_project_id
    )
    when public.org_is_team(p_org_id) then public.standalone_org_access_role(
      p_org_id,
      p_chat_user_id,
      p_user_id,
      (
        select g.role from public.chat_access_grants g
        where g.chat_id = p_chat_id
          and coalesce(p_user_email, '') <> ''
          and g.email = lower(p_user_email)
        limit 1
      )
    )
    when p_chat_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.chat_access_grants g
      where g.chat_id = p_chat_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end), public.org_private_access_role(p_org_id,'chat',p_chat_id,p_user_id));
$$;

-- GET /chat. The list form of chat_access_role above: the same ladder, evaluated
-- with set-based joins so the planner reaches the caller's chats through indexes
-- instead of calling the verdict for every row (NORTHWRIT-BACKEND-F). Kept next to
-- the verdict it mirrors; backend/src/modules/chat/__tests__/chat.overview.sql
-- proves the two agree row for row.
create or replace function public.get_chats_overview(
  p_user_id text,
  p_user_email text,
  p_limit integer default null,
  p_offset integer default 0,
  p_before_updated_at timestamptz default null,
  p_before_id uuid default null,
  p_workspace text default null
)
returns table (
  id uuid,
  project_id uuid,
  user_id text,
  title text,
  model text,
  created_at timestamptz,
  updated_at timestamptz,
  project_name text,
  is_owner boolean,
  access_role text
)
language sql
stable
set search_path = public
as $$
-- Who is asking. The API passes the account id as text and the ladder only
-- ever compares it as text, so a value that is not a uuid matches no creator;
-- grants are stored lowercased.
with actor as materialized (
  select
    case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         then p_user_id::uuid end as id,
    case when coalesce(p_user_email, '') <> '' then lower(p_user_email) end as email
),
-- The caller's organizations, plus the one derived fact the private-content
-- fallback needs (can_access_org_private_content, inlined).
membership as materialized (
  select m.org_id, m.role,
         (o.kind = 'team' and o.deleted_at is null
          and (m.role = 'owner' or (m.role = 'admin' and m.can_access_private_content))) as opens_private
  from public.org_members m
  join public.organizations o on o.id = m.org_id
  where m.user_id = (select id from actor)
),
-- Projects worth a verdict. Each indexed lookup is a superset of one branch
-- of project_access_role, so no reachable project is missed; the verdict
-- below removes the rest.
project_candidates as materialized (
  select p.id from public.projects p where p.user_id = (select id from actor)
  union
  select p.id from public.projects p join membership m on m.org_id = p.org_id
  union
  select g.project_id from public.project_access_grants g where g.email = (select email from actor)
  union
  select x.item_id from public.org_private_content_access x
    where x.user_id = (select id from actor) and x.kind = 'project'
),
-- project_access_role, set-based: the same branches in the same order, one
-- row per candidate. The coalesce is its org_private_access_role fallback
-- (a private project the caller opened as an owner or permitted admin).
reachable_projects as materialized (
  select p.id, p.name,
    coalesce(
      case
        when p.org_id is not null and (o.id is null or o.deleted_at is not null) then null
        when p.archived_at is not null then null
        when p.org_id is not null then
          case
            when m.org_id is null then null
            when p.user_id = (select id from actor) then 'owner'
            when m.role = 'owner' and (p.visibility = 'organization'
                 or public.project_is_ownerless(p.id, p.user_id, p.org_id)) then 'owner'
            when ov.role = 'deny' then null
            when ov.role in ('owner', 'editor', 'viewer') then ov.role
            when p.visibility = 'organization' then 'editor'
          end
        when p.user_id = (select id from actor) then 'owner'
        else g.role
      end,
      case when x.item_id is not null and m.opens_private
                and p.archived_at is null and p.visibility = 'private' then 'viewer' end
    ) as role
  from project_candidates c
  join public.projects p on p.id = c.id
  left join public.organizations o on o.id = p.org_id
  left join membership m on m.org_id = p.org_id
  left join public.project_org_access_overrides ov
    on ov.project_id = p.id and ov.org_id = p.org_id and ov.user_id = (select id from actor)
  left join public.project_access_grants g on g.project_id = p.id and g.email = (select email from actor)
  left join public.org_private_content_access x
    on x.org_id = p.org_id and x.user_id = (select id from actor) and x.kind = 'project' and x.item_id = p.id
),
-- Direct chat grants and opened private chats for the caller; both tiny.
granted_chats as materialized (
  select g.chat_id, g.role from public.chat_access_grants g where g.email = (select email from actor)
),
opened_chats as materialized (
  select x.org_id, x.item_id from public.org_private_content_access x
  where x.user_id = (select id from actor) and x.kind = 'chat'
)
-- chat_access_role, set-based, evaluated only for rows the candidate predicate
-- admits. Branch order mirrors the function; the coalesce is its
-- org_private_access_role fallback (an opened private standalone chat).
select c.id, c.project_id, c.user_id::text as user_id, c.title, c.model, c.created_at, c.updated_at,
       rp.name as project_name,
       coalesce(c.user_id = (select id from actor), false) as is_owner,
       verdict.role as access_role
from public.chats c
left join reachable_projects rp on rp.id = c.project_id
left join granted_chats g on g.chat_id = c.id
left join opened_chats x on x.item_id = c.id and x.org_id = c.org_id
left join membership m on m.org_id = c.org_id
left join public.organizations o on o.id = c.org_id
cross join lateral (
  select coalesce(
    case
      when c.org_id is not null and (o.id is null or o.deleted_at is not null) then null
      when c.project_id is not null then rp.role
      when o.kind = 'team' then
        case when m.org_id is null then null
             when c.user_id = (select id from actor) then 'owner'
             else g.role end
      when c.user_id = (select id from actor) then 'owner'
      else g.role
    end,
    case when x.item_id is not null and m.opens_private and c.project_id is null then 'viewer' end
  ) as role
) verdict
where c.archived_at is null
  and public.workspace_matches(p_workspace, c.org_id)
  and (
    p_before_updated_at is null
    or c.updated_at < p_before_updated_at
    or (c.updated_at = p_before_updated_at and c.id > p_before_id)
  )
  -- Candidates: four indexable facts. The scalar subqueries become InitPlans,
  -- so the planner can BitmapOr idx_chats_user, idx_chats_project and the
  -- primary key instead of walking chats in activity order.
  and (c.user_id = (select id from actor)
    or c.project_id = any (array(select id from reachable_projects where role is not null))
    or c.id = any (array(select chat_id from granted_chats))
    or c.id = any (array(select item_id from opened_chats)))
  and verdict.role is not null
order by c.updated_at desc, c.id asc
limit case when p_limit is null then null else greatest(1, least(p_limit, 100)) end
offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.review_access_role(
  p_review_id uuid,
  p_review_user_id uuid,
  p_project_id uuid,
  p_org_id uuid,
  p_user_id text,
  p_user_email text
)
returns text
language sql
stable
set search_path = public
as $$
  select coalesce((case
    when not public.org_is_active(p_org_id) then null
    when exists(select 1 from public.tabular_reviews where id=p_review_id and archived_at is not null) then null
    when p_project_id is not null then (
      select public.project_access_role(
        p.id, p.user_id, p.org_id, p_user_id, p_user_email
      ) from public.projects p where p.id = p_project_id
    )
    when public.org_is_team(p_org_id) then public.standalone_org_access_role(
      p_org_id,
      p_review_user_id,
      p_user_id,
      (
        select g.role from public.tabular_review_access_grants g
        where g.tabular_review_id = p_review_id
          and coalesce(p_user_email, '') <> ''
          and g.email = lower(p_user_email)
        limit 1
      )
    )
    when p_review_user_id::text = p_user_id then 'owner'
    else (
      select g.role from public.tabular_review_access_grants g
      where g.tabular_review_id = p_review_id
        and coalesce(p_user_email, '') <> ''
        and g.email = lower(p_user_email)
      limit 1
    )
  end), public.org_private_access_role(p_org_id,'tabular_review',p_review_id,p_user_id));
$$;

create or replace function public.organization_audit_events(p_org_id uuid,p_actor_id uuid,p_actor_email text)
returns setof public.audit_events language sql stable set search_path = public, pg_temp as $$
  with scoped as (
    select a.*, (
      (a.action like 'org.%' and (a.action not in ('org.private_content.opened','org.private_content.closed') or public.can_access_org_private_content(p_org_id,p_actor_id))) or a.user_id=p_actor_id
      or public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email) is not null
      or public.chat_access_role(c.id,c.user_id,c.project_id,c.org_id,p_actor_id::text,p_actor_email) is not null
      or public.review_access_role(v.id,v.user_id,v.project_id,v.org_id,p_actor_id::text,p_actor_email) is not null
      or (d.id is not null and (
        public.project_access_role(dp.id,dp.user_id,dp.org_id,p_actor_id::text,p_actor_email) is not null
        or public.workflow_access_role(w.id,w.user_id,w.org_id,p_actor_id::text,p_actor_email) is not null
        or (d.project_id is null and d.workflow_id is null and d.user_id=p_actor_id and d.archived_at is null)
        or public.org_private_document_access(d.org_id,d.id,p_actor_id::text)
      ))
    ) as can_view
    from public.audit_events a
    left join public.projects p on p.id=a.project_id
    left join public.chats c on c.id=a.chat_id
    left join public.tabular_reviews v on v.id=a.review_id
    left join public.documents d on d.id=a.document_id
    left join public.projects dp on dp.id=d.project_id
    left join public.workflows w on w.id=d.workflow_id
    where a.org_id=p_org_id and exists(
      select 1 from public.active_org_members m where m.org_id=p_org_id and m.user_id=p_actor_id and m.role in ('owner','admin')
    )
  )
  select (jsonb_populate_record(null::public.audit_events, (to_jsonb(s)-'can_view') ||
    case when s.can_view then '{}'::jsonb else jsonb_build_object(
      'title',null,'detail',null,'project_id',null,'chat_id',null,'review_id',null,'document_id',null
    ) end)).* from scoped s;
$$;

-- Migration date: 2026-10-14
-- Discover private organization items from their audit events. Viewing an event
-- does not open the item: the existing audited open transaction grants viewer.
create or replace function public.organization_audit_events(p_org_id uuid,p_actor_id uuid,p_actor_email text)
returns setof public.audit_events language sql stable set search_path = public, pg_temp as $$
  with scoped as (
    select a.*, private_item.access as private_access, (
      private_item.access is not null
      or (a.action like 'org.%' and (a.action not in ('org.private_content.opened','org.private_content.closed') or public.can_access_org_private_content(p_org_id,p_actor_id)))
      or a.user_id=p_actor_id
      or public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email) is not null
      or public.chat_access_role(c.id,c.user_id,c.project_id,c.org_id,p_actor_id::text,p_actor_email) is not null
      or public.review_access_role(v.id,v.user_id,v.project_id,v.org_id,p_actor_id::text,p_actor_email) is not null
      or (d.id is not null and (
        public.project_access_role(dp.id,dp.user_id,dp.org_id,p_actor_id::text,p_actor_email) is not null
        or public.workflow_access_role(w.id,w.user_id,w.org_id,p_actor_id::text,p_actor_email) is not null
        or (d.project_id is null and d.workflow_id is null and d.user_id=p_actor_id and d.archived_at is null)
        or public.org_private_document_access(d.org_id,d.id,p_actor_id::text)
      ))
    ) as can_view
    from public.audit_events a
    left join public.projects p on p.id=a.project_id and p.org_id=p_org_id
    left join public.chats c on c.id=a.chat_id and c.org_id=p_org_id and c.archived_at is null
    left join public.tabular_reviews v on v.id=a.review_id and v.org_id=p_org_id and v.archived_at is null
    left join public.documents d on d.id=a.document_id and d.org_id=p_org_id and d.archived_at is null
    left join public.projects dp on dp.id=d.project_id and dp.org_id=p_org_id
    left join public.workflows w on w.id=d.workflow_id and w.org_id=p_org_id
    left join lateral (
      select jsonb_build_object('kind',item.kind,'item_id',item.item_id,'has_access',
        public.org_private_access_role(p_org_id,item.kind,item.item_id,p_actor_id::text) is not null) as access
      from public.org_private_content_items(p_org_id) item
      where public.can_access_org_private_content(p_org_id,p_actor_id)
        and item.user_id is distinct from p_actor_id
        -- Resolve the affected item first, then its current private parent.
        -- Missing, archived, or moved items cannot fall back to another ID on
        -- the old event. Catalog membership enforces current organization scope.
        and (item.kind,item.item_id::text) = (
          case
            when a.document_id is not null then case when d.project_id is not null then 'project' when d.workflow_id is not null then 'workflow' else 'document' end
            when a.review_id is not null then case when v.project_id is not null then 'project' else 'tabular_review' end
            when a.chat_id is not null then case when c.project_id is not null then 'project' else 'chat' end
            when a.project_id is not null then 'project'
            when a.action in ('org.private_content.opened','org.private_content.closed') then a.detail->>'kind'
            when a.detail->>'workflow_id' is not null then 'workflow'
          end,
          case
            when a.document_id is not null then coalesce(d.project_id,d.workflow_id,d.id)::text
            when a.review_id is not null then coalesce(v.project_id,v.id)::text
            when a.chat_id is not null then coalesce(c.project_id,c.id)::text
            when a.project_id is not null then p.id::text
            when a.action in ('org.private_content.opened','org.private_content.closed') then a.detail->>'item_id'
            else a.detail->>'workflow_id'
          end
        )
    ) private_item on true
    where a.org_id=p_org_id and exists(
      select 1 from public.active_org_members m where m.org_id=p_org_id and m.user_id=p_actor_id and m.role in ('owner','admin')
    )
  )
  select (jsonb_populate_record(null::public.audit_events, (to_jsonb(s)-'can_view'-'private_access') ||
    case when s.can_view then jsonb_build_object('detail',
      -- This descriptor is server-derived, never trusted from stored metadata.
      case when s.private_access is null then s.detail-'private_content_access'
        else (coalesce(s.detail,'{}'::jsonb)-'private_content_access') || jsonb_build_object('private_content_access',s.private_access) end
    ) else jsonb_build_object(
      'title',null,'detail',null,'project_id',null,'chat_id',null,'review_id',null,'document_id',null
    ) end
  )).* from scoped s;
$$;
revoke all on function public.organization_audit_events(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.organization_audit_events(uuid,uuid,text) to service_role;

-- Migration date: 2026-10-14
-- Search distinct people who acted in this organization, including former
-- members. Only identities already visible in its audit log are returned.
create index if not exists audit_events_org_actor_created
  on public.audit_events(org_id, user_id, created_at desc, id desc);

create or replace function public.organization_audit_actors(
  p_org_id uuid, p_actor_id uuid, p_search text default '',
  p_offset integer default 0, p_limit integer default 21
)
returns table(user_id uuid, email text, display_name text, profile_photo text)
language sql stable set search_path = public, pg_temp as $$
  with actors as (
    select distinct on (a.user_id) a.user_id, a.user_email
    from public.audit_events a
    where a.org_id = p_org_id and a.user_id is not null and exists (
      select 1 from public.active_org_members m
      where m.org_id = p_org_id and m.user_id = p_actor_id
        and m.role in ('owner', 'admin')
    )
    order by a.user_id, a.created_at desc, a.id desc
  ), identities as (
    select a.user_id, coalesce(nullif(btrim(p.email), ''), a.user_email) as email,
      nullif(btrim(p.display_name), '') as display_name, p.profile_photo,
      a.user_email as recorded_email
    from actors a left join public.user_profiles p on p.user_id = a.user_id
  )
  select i.user_id, i.email, i.display_name, i.profile_photo from identities i
  where strpos(lower(coalesce(i.display_name, '')), lower(left(coalesce(p_search, ''), 200))) > 0
    or strpos(lower(coalesce(i.email, '')), lower(left(coalesce(p_search, ''), 200))) > 0
    or strpos(lower(coalesce(i.recorded_email, '')), lower(left(coalesce(p_search, ''), 200))) > 0
  order by lower(coalesce(i.display_name, i.email, i.user_id::text)), i.user_id
  limit greatest(0, least(coalesce(p_limit, 21), 51))
  offset greatest(0, coalesce(p_offset, 0));
$$;
revoke all on function public.organization_audit_actors(uuid,uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.organization_audit_actors(uuid,uuid,text,integer,integer) to service_role;

-- Migration date: 2026-10-14
-- Preserve lifecycle serialization without blocking ordinary organization updates.
create or replace function public.require_active_organization()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op='UPDATE' and old.org_id is not null then
    perform 1 from public.organizations where id=old.org_id and deleted_at is null for key share;
    if not found then raise exception 'Organization is unavailable' using errcode='23514'; end if;
  end if;
  if new.org_id is not null then
    perform 1 from public.organizations where id=new.org_id and deleted_at is null for key share;
    if not found then raise exception 'Organization is unavailable' using errcode='23514'; end if;
  end if;
  return new;
end;
$$;

-- Account deletion may cascade memberships while an organization is deleted.
create or replace function public.cleanup_removed_org_member_overrides()
returns trigger language plpgsql set search_path = public as $$
declare item record; successor uuid; actor uuid; item_table text; item_title text;
declare snapshot jsonb; active boolean; former_user uuid;
begin
  select deleted_at is null into active from public.organizations where id=old.org_id for update;
  if not found then return old; end if;
  if public.org_is_team(old.org_id) then
    -- The auth row is already gone during an account-deletion cascade.
    select id into former_user from auth.users where id=old.user_id;
    if active then
      successor:=coalesce(nullif(current_setting('northwrit.departure_successor',true),'')::uuid,
      public.org_default_departure_successor(old.org_id,array[old.user_id]));
      actor:=coalesce(nullif(current_setting('northwrit.departure_actor',true),'')::uuid,successor);
    end if;
    -- Sharing writes lock their parent. Lock roots before classifying them.
    perform id from public.projects where org_id=old.org_id order by id for update;
    perform id from public.workflows where org_id=old.org_id order by id for update;
    perform id from public.chats where org_id=old.org_id order by id for update;
    perform id from public.tabular_reviews where org_id=old.org_id order by id for update;
    perform id from public.documents where org_id=old.org_id order by id for update;
    -- Deleted organizations cannot transfer work. Archive every departure
    -- item so restoring the organization never exposes ownerless private work.
    select coalesce(jsonb_agg(to_jsonb(i) ||
      case when active then '{}'::jsonb else '{"disposition":"archive"}'::jsonb end),'[]') into snapshot
      from public.org_members_departure_items(old.org_id,array[old.user_id]) i;
    for item in select * from jsonb_to_recordset(snapshot) as x(kind text,item_id uuid,title text,disposition text) loop
      if item.disposition='transfer' then
        if successor is null or successor=old.user_id then
          raise exception 'An organization must keep at least one owner' using errcode='23514';
        end if;
        perform public.assign_org_departure_item(old.org_id,item.kind,item.item_id,successor,actor);
      else
        item_table:=case item.kind when 'project' then 'projects' when 'workflow' then 'workflows'
          when 'chat' then 'chats' when 'tabular_review' then 'tabular_reviews' else 'documents' end;
        if item.kind='document' then
          select coalesce(v.filename,'Untitled document') into item_title from public.documents d
            left join public.document_versions v on v.id=d.current_version_id where d.id=item.item_id;
        else
          execute format('select coalesce(%I, ''Untitled'') from public.%I where id=$1',
            case when item.kind='project' then 'name' else 'title' end,item_table) into item_title using item.item_id;
        end if;
        insert into public.org_departure_archives(org_id,kind,item_id,former_user_id,title)
          values(old.org_id,item.kind,item.item_id,former_user,item_title) on conflict(kind,item_id) do nothing;
        -- Null creator prevents a re-invited member reclaiming archived work.
        execute format('update public.%I set archived_at=now(),user_id=null where id=$1',item_table) using item.item_id;
        if item.kind='chat' then delete from public.chat_access_grants where chat_id=item.item_id;
        elsif item.kind='tabular_review' then delete from public.tabular_review_access_grants where tabular_review_id=item.item_id;
        end if;
      end if;
      insert into public.org_departure_events(org_id,actor_id,action,detail) values(old.org_id,actor,
        case when item.disposition='transfer' then 'item.transferred' else 'item.archived' end,
        jsonb_build_object('kind',item.kind,'item_id',item.item_id,'assigned_to',case when item.disposition='transfer' then successor end));
    end loop;
    insert into public.org_departure_events(org_id,actor_id,action,detail)
      values(old.org_id,actor,'member.departed',jsonb_build_object('transferred',
        (select count(*) from jsonb_array_elements(snapshot) x where x->>'disposition'='transfer'),
        'archived',(select count(*) from jsonb_array_elements(snapshot) x where x->>'disposition'='archive')));
  end if;
  if public.org_is_team(old.org_id) then
    update public.projects set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.workflows set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.chats set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.tabular_reviews set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.documents set user_id=null where org_id=old.org_id and user_id=old.user_id;
  end if;
  delete from public.project_org_access_overrides where org_id=old.org_id and user_id=old.user_id;
  delete from public.workflow_org_access_overrides where org_id=old.org_id and user_id=old.user_id;
  delete from public.chat_access_grants g using public.chats c,public.user_profiles p
    where g.chat_id=c.id and c.org_id=old.org_id and p.user_id=old.user_id and g.email=lower(p.email);
  delete from public.tabular_review_access_grants g using public.tabular_reviews r,public.user_profiles p
    where g.tabular_review_id=r.id and r.org_id=old.org_id and p.user_id=old.user_id and g.email=lower(p.email);
  return old;
end;
$$;

-- Migration date: 2026-10-14
-- Restrict expensive audit redaction to selected rows without relaxing search_path.
create or replace function public.organization_audit_events(p_org_id uuid,p_actor_id uuid,p_actor_email text,p_event_ids uuid[])
returns setof public.audit_events language sql stable set search_path = public, pg_temp as $$
  with scoped as (
    select a.*, private_item.access as private_access, (
      private_item.access is not null
      or (a.action like 'org.%' and (a.action not in ('org.private_content.opened','org.private_content.closed') or public.can_access_org_private_content(p_org_id,p_actor_id)))
      or a.user_id=p_actor_id
      or public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email) is not null
      or public.chat_access_role(c.id,c.user_id,c.project_id,c.org_id,p_actor_id::text,p_actor_email) is not null
      or public.review_access_role(v.id,v.user_id,v.project_id,v.org_id,p_actor_id::text,p_actor_email) is not null
      or (d.id is not null and (
        public.project_access_role(dp.id,dp.user_id,dp.org_id,p_actor_id::text,p_actor_email) is not null
        or public.workflow_access_role(w.id,w.user_id,w.org_id,p_actor_id::text,p_actor_email) is not null
        or (d.project_id is null and d.workflow_id is null and d.user_id=p_actor_id and d.archived_at is null)
        or public.org_private_document_access(d.org_id,d.id,p_actor_id::text)
      ))
    ) as can_view
    from public.audit_events a
    left join public.projects p on p.id=a.project_id and p.org_id=p_org_id
    left join public.chats c on c.id=a.chat_id and c.org_id=p_org_id and c.archived_at is null
    left join public.tabular_reviews v on v.id=a.review_id and v.org_id=p_org_id and v.archived_at is null
    left join public.documents d on d.id=a.document_id and d.org_id=p_org_id and d.archived_at is null
    left join public.projects dp on dp.id=d.project_id and dp.org_id=p_org_id
    left join public.workflows w on w.id=d.workflow_id and w.org_id=p_org_id
    left join lateral (
      select jsonb_build_object('kind',item.kind,'item_id',item.item_id,'has_access',
        public.org_private_access_role(p_org_id,item.kind,item.item_id,p_actor_id::text) is not null) as access
      from public.org_private_content_items(p_org_id) item
      where public.can_access_org_private_content(p_org_id,p_actor_id)
        and item.user_id is distinct from p_actor_id
        -- Resolve the affected item first, then its current private parent.
        -- Missing, archived, or moved items cannot fall back to another ID on
        -- the old event. Catalog membership enforces current organization scope.
        and (item.kind,item.item_id::text) = (
          case
            when a.document_id is not null then case when d.project_id is not null then 'project' when d.workflow_id is not null then 'workflow' else 'document' end
            when a.review_id is not null then case when v.project_id is not null then 'project' else 'tabular_review' end
            when a.chat_id is not null then case when c.project_id is not null then 'project' else 'chat' end
            when a.project_id is not null then 'project'
            when a.action in ('org.private_content.opened','org.private_content.closed') then a.detail->>'kind'
            when a.detail->>'workflow_id' is not null then 'workflow'
          end,
          case
            when a.document_id is not null then coalesce(d.project_id,d.workflow_id,d.id)::text
            when a.review_id is not null then coalesce(v.project_id,v.id)::text
            when a.chat_id is not null then coalesce(c.project_id,c.id)::text
            when a.project_id is not null then p.id::text
            when a.action in ('org.private_content.opened','org.private_content.closed') then a.detail->>'item_id'
            else a.detail->>'workflow_id'
          end
        )
    ) private_item on true
    where a.org_id=p_org_id and (p_event_ids is null or a.id=any(p_event_ids)) and exists(
      select 1 from public.active_org_members m where m.org_id=p_org_id and m.user_id=p_actor_id and m.role in ('owner','admin')
    )
  )
  select (jsonb_populate_record(null::public.audit_events, (to_jsonb(s)-'can_view'-'private_access') ||
    case when s.can_view then jsonb_build_object('detail',
      -- This descriptor is server-derived, never trusted from stored metadata.
      case when s.private_access is null then s.detail-'private_content_access'
        else (coalesce(s.detail,'{}'::jsonb)-'private_content_access') || jsonb_build_object('private_content_access',s.private_access) end
    ) else jsonb_build_object(
      'title',null,'detail',null,'project_id',null,'chat_id',null,'review_id',null,'document_id',null
    ) end
  )).* from scoped s;
$$;
revoke all on function public.organization_audit_events(uuid,uuid,text,uuid[]) from public,anon,authenticated;
grant execute on function public.organization_audit_events(uuid,uuid,text,uuid[]) to service_role;

-- Preserve the existing unpaged SQL API for internal callers.
create or replace function public.organization_audit_events(p_org_id uuid,p_actor_id uuid,p_actor_email text)
returns setof public.audit_events language sql stable set search_path = public, pg_temp as $$
  select * from public.organization_audit_events(p_org_id,p_actor_id,p_actor_email,null::uuid[]);
$$;
revoke all on function public.organization_audit_events(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.organization_audit_events(uuid,uuid,text) to service_role;

-- Page and count authorized metadata before resolving resource access. Title
-- search/sort deliberately redact first so hidden titles cannot affect results.
create or replace function public.organization_audit_events_page(
  p_org_id uuid, p_actor_id uuid, p_actor_email text,
  p_filter jsonb default '{}'::jsonb,
  p_sort_by text default 'created_at', p_sort_direction text default 'desc',
  p_offset integer default 0, p_limit integer default 50
) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare candidates text; filtered text; result jsonb; ordering text;
begin
  if not exists(select 1 from public.active_org_members m
    where m.org_id=p_org_id and m.user_id=p_actor_id and m.role in ('owner','admin')) then
    return jsonb_build_object('events','[]'::jsonb,'total',0);
  end if;
  if p_sort_by is null or p_sort_by not in ('created_at','user_email','title','model')
    or p_sort_direction is null or p_sort_direction not in ('asc','desc') then
    raise exception 'Invalid audit sort' using errcode='22023';
  end if;
  p_limit:=greatest(1,least(coalesce(p_limit,50),2000));
  p_offset:=greatest(0,least(coalesce(p_offset,0),200000000));
  ordering:=format('%I %s nulls last, id asc',p_sort_by,p_sort_direction);
  -- Only allowlisted sort identifiers are interpolated. All filter values
  -- remain bound parameters, including arrays, search patterns and dates.
  candidates:=$query$
    select a.* from public.audit_events a where a.org_id=$1
      -- Profile matches are resolved once per call: the organization's
      -- distinct actors (an index seek per actor, as organization_audit_actors
      -- does), each profile read by its key, instead of a profile probe per
      -- event or a pass over every profile on the platform.
      and ($4->>'username_pattern' is null or a.user_email ilike $4->>'username_pattern'
        or a.user_id = any(array(
          with recursive actors as (
            (select e.user_id from public.audit_events e
              where e.org_id=$1 and e.user_id is not null order by e.user_id limit 1)
            union all
            select next_actor.user_id from actors previous cross join lateral (
              select e.user_id from public.audit_events e
              where e.org_id=$1 and e.user_id>previous.user_id order by e.user_id limit 1
            ) next_actor
          )
          select profile.user_id from actors cross join lateral (
            select p.user_id,p.display_name,p.email from public.user_profiles p where p.user_id=actors.user_id offset 0
          ) profile
          where profile.display_name ilike $4->>'username_pattern' or profile.email ilike $4->>'username_pattern')))
      and ($4->>'action' is null or a.action=$4->>'action')
      and ($4->>'status' is null or a.status=$4->>'status')
      and ($4->>'surface' is null or a.surface=$4->>'surface')
      and ($4->>'actor_user_id' is null or a.user_id=($4->>'actor_user_id')::uuid)
      and ($4->>'from' is null or a.created_at>=($4->>'from')::timestamptz)
      and ($4->>'to' is null or a.created_at<=($4->>'to')::timestamptz)
      and (not ($4 ? 'event_ids') or a.id=any(array(select jsonb_array_elements_text($4->'event_ids')::uuid)))
      and (not ($4 ? 'user_ids') or a.user_id=any(array(select jsonb_array_elements_text($4->'user_ids')::uuid)))
  $query$;
  if p_filter->>'title_pattern' is not null or p_sort_by='title' then
    -- These operations depend on visible titles, so they necessarily inspect
    -- the metadata-filtered candidates. Materialize once for both count/page.
    filtered:=format($query$
      with candidates as (%s), visible as materialized (
        select * from public.organization_audit_events($1,$2,$3,array(select id from candidates))
      ), filtered as not materialized (
        select * from visible where $4->>'title_pattern' is null or title ilike $4->>'title_pattern'
      ), page as (select * from filtered order by %s limit $5 offset $6)
      select jsonb_build_object(
        'events',coalesce((select jsonb_agg(to_jsonb(page) order by %s) from page),'[]'::jsonb),
        'total',(select count(*) from filtered))
    $query$,candidates,ordering,ordering);
  else
    -- NOT MATERIALIZED permits the count and page to use separate index scans.
    -- The expensive resource joins/permission checks see only this page's IDs.
    filtered:=format($query$
      with candidates as not materialized (%s),
      page as materialized (select id from candidates order by %s limit $5 offset $6),
      visible as (
        select * from public.organization_audit_events($1,$2,$3,array(select id from page))
      )
      select jsonb_build_object(
        'events',coalesce((select jsonb_agg(to_jsonb(visible) order by %s) from visible),'[]'::jsonb),
        'total',(select count(*) from candidates))
    $query$,candidates,ordering,ordering);
  end if;
  execute filtered into result using p_org_id,p_actor_id,p_actor_email,coalesce(p_filter,'{}'::jsonb),p_limit,p_offset;
  return result;
end;
$$;
revoke all on function public.organization_audit_events_page(uuid,uuid,text,jsonb,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.organization_audit_events_page(uuid,uuid,text,jsonb,text,text,integer,integer) to service_role;

-- Migration date: 2026-10-15
-- Text is derived from one revision of one version. Version ids may survive
-- editor saves and tracked-change resolution, so they are not cache identities.
-- A constant initial revision uses PostgreSQL's metadata-only column default.
-- Cache/job identities include version_id, so legacy versions may safely share it.
-- New versions and subsequent content edits receive a fresh random revision.
alter table public.document_versions add column if not exists text_revision uuid not null
  default '00000000-0000-0000-0000-000000000000'::uuid;
alter table public.document_versions alter column text_revision set default gen_random_uuid();
create table if not exists public.document_version_texts (
  version_id uuid primary key references public.document_versions(id) on delete cascade,
  source_revision uuid not null,
  extractor_version integer not null default 1,
  status text not null default 'pending' check (status in ('pending','processing','ready','failed')),
  text_content text,
  source_sha256 text,
  textless_page_count integer,
  error_code text,
  updated_at timestamptz not null default now(),
  constraint document_version_texts_ready check ((status = 'ready') = (text_content is not null))
);
alter table public.document_version_texts enable row level security;
revoke all on public.document_version_texts from public, anon, authenticated;
grant select,insert,update,delete on public.document_version_texts to service_role;
create extension if not exists pg_trgm;
-- Managed Supabase may install extensions outside public.
do $$
declare extension_schema text;
begin
  select n.nspname into extension_schema from pg_extension e
    join pg_namespace n on n.oid=e.extnamespace where e.extname='pg_trgm';
  execute format('create index if not exists document_version_texts_find_idx on public.document_version_texts using gin (lower(text_content) %I.gin_trgm_ops) where status = %L',extension_schema,'ready');
end;
$$;

create or replace function public.queue_document_text(p_version_id uuid, p_retry_failed boolean default false)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.document_versions%rowtype; t public.document_version_texts%rowtype;
begin
  select * into v from public.document_versions where id=p_version_id and deleted_at is null and storage_path is not null for update;
  if not found then return false; end if;
  select * into t from public.document_version_texts where version_id=v.id;
  if t.source_revision=v.text_revision and t.extractor_version=1 and
    (t.status='ready' or (t.status='failed' and not p_retry_failed)) then return false; end if;
  if exists(select 1 from public.db_jobs where dedupe_key='document.text:'||v.id||':'||v.text_revision
    and status in ('pending','running')) then return false; end if;
  insert into public.document_version_texts(version_id,source_revision)
    values(v.id,v.text_revision)
    on conflict(version_id) do update set source_revision=excluded.source_revision,
      extractor_version=1,status='pending',text_content=null,source_sha256=null,
      textless_page_count=null,error_code=null,updated_at=now();
  insert into public.db_jobs(kind,payload,dedupe_key,max_attempts,run_at)
    values('document.extract_text',jsonb_build_object('versionId',v.id,'revision',v.text_revision),
      'document.text:'||v.id||':'||v.text_revision,3,now()+interval '2 seconds')
    on conflict do nothing;
  return true;
end;
$$;

create or replace function public.document_text_revision_changed()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.storage_path is distinct from old.storage_path
    or new.content_sha256 is distinct from old.content_sha256
    or new.file_type is distinct from old.file_type
    or new.deleted_at is distinct from old.deleted_at then
    new.text_revision := gen_random_uuid();
  else
    -- Do not permit metadata-only writes to forge a cache revision.
    new.text_revision := old.text_revision;
  end if;
  return new;
end;
$$;
create or replace function public.document_text_changed()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.deleted_at is not null or new.storage_path is null then
    delete from public.document_version_texts where version_id=new.id;
  elsif tg_op='INSERT' or new.text_revision is distinct from old.text_revision then
    perform public.queue_document_text(new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists document_text_revision_changed on public.document_versions;
create trigger document_text_revision_changed before update on public.document_versions
  for each row execute function public.document_text_revision_changed();
drop trigger if exists document_text_changed on public.document_versions;
create trigger document_text_changed after insert or update on public.document_versions
  for each row execute function public.document_text_changed();

-- A job that kills its worker is failed by claim_db_jobs' stale sweep, which
-- runs no TypeScript failure hook. Fail the text row whenever its job fails,
-- or backfill_document_text queues the same file again forever.
create or replace function public.document_text_job_failed()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v uuid; r uuid;
begin
  begin
    v := (new.payload->>'versionId')::uuid;
    r := (new.payload->>'revision')::uuid;
  exception when invalid_text_representation then
    return null;
  end;
  update public.document_version_texts
     set status='failed',text_content=null,error_code='extraction_failed',updated_at=now()
   where version_id=v and source_revision=r and status in ('pending','processing');
  return null;
end;
$$;
drop trigger if exists document_text_job_failed on public.db_jobs;
create trigger document_text_job_failed after update of status on public.db_jobs
  for each row when (new.kind='document.extract_text' and new.status='failed' and old.status is distinct from 'failed')
  execute function public.document_text_job_failed();

-- Bounded and resumable: rows/jobs themselves are the checkpoint. Prioritize
-- active versions, then history. Failed rows require an explicit retry request.
create or replace function public.backfill_document_text(p_limit integer default 100, p_retry_failed boolean default false)
returns integer language plpgsql security invoker set search_path=public,pg_temp as $$
declare row record; queued integer := 0;
begin
  -- Work starts from the unfinished text rows (partial index). Every live
  -- version with a source file has a row for its current revision and
  -- extractor: document_text_changed queues one on insert and on every
  -- revision change, and 20261101_23 turned versions from before text
  -- search into pending rows. So no live version is missing a row or has a
  -- stale one, and "pending or processing" is the whole old work list.
  -- Bumping extractor_version must turn its outdated rows pending likewise.
  for row in
    select v.id from public.document_version_texts t
    join public.document_versions v on v.id=t.version_id
    join public.documents d on d.id=v.document_id
    where t.status <> 'ready'
      and (t.status in ('pending','processing') or (p_retry_failed and t.status='failed'))
      and v.deleted_at is null and v.storage_path is not null and d.archived_at is null
      and not exists(select 1 from public.db_jobs j where j.dedupe_key='document.text:'||v.id||':'||v.text_revision
        and j.status in ('pending','running'))
    order by (v.id=d.current_version_id) desc, v.id
    limit least(greatest(coalesce(p_limit,100),1),500)
    for update of v skip locked
  loop
    if public.queue_document_text(row.id,p_retry_failed) then queued:=queued+1; end if;
  end loop;
  return queued;
end;
$$;

-- Lock in the same order as the lifecycle trigger. An obsolete job can never
-- publish after a newer save, including replacement of bytes within one version.
create or replace function public.publish_document_text(p_version_id uuid,p_revision uuid,p_text text,p_sha256 text,p_textless_pages integer)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  perform 1 from public.document_versions where id=p_version_id and text_revision=p_revision and deleted_at is null for update;
  if not found then return false; end if;
  update public.document_version_texts set status='ready',text_content=p_text,
    source_sha256=p_sha256,textless_page_count=p_textless_pages,error_code=null,updated_at=now()
    where version_id=p_version_id and source_revision=p_revision and extractor_version=1;
  return found;
end;
$$;

-- Server-only policy shared by find and read; counts and snippets use exactly
-- the same permissions. Organization membership/denials are evaluated live.
create or replace function public.document_text_access(p_document_id uuid,p_user_id text,p_user_email text)
returns boolean language sql stable set search_path=public,pg_temp as $$
  select exists(select 1 from public.documents d
    left join public.projects p on p.id=d.project_id
    left join public.workflows w on w.id=d.workflow_id
    where d.id=p_document_id and d.archived_at is null and public.org_is_active(d.org_id)
      and case
        when d.project_id is not null then public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) is not null
        when d.workflow_id is not null then public.workflow_access_role(w.id,w.user_id,w.org_id,p_user_id,p_user_email) is not null
        else (d.user_id::text=p_user_id and (d.org_id is null or exists(
          select 1 from public.org_members m where m.org_id=d.org_id and m.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end))))
          or public.org_private_document_access(d.org_id,d.id,p_user_id)
      end);
$$;

-- Literal, case-insensitive matching. %, _, backslashes and regex syntax are
-- data. Offsets are zero-based Unicode character offsets into extracted text.
create or replace function public.find_document_text(
  p_user_id text,p_user_email text,p_workspace text,p_scope text,p_query text,
  p_project_id uuid default null,p_document_id uuid default null,p_version_id uuid default null,
  p_limit integer default 10,p_offset integer default 0
) returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb; page_limit integer:=least(greatest(coalesce(p_limit,10),1),20);
begin
  if p_scope is null or p_scope not in ('project','library','templates','document') or p_query is null
    or char_length(trim(p_query))<2 or char_length(p_query)>500
    or p_offset is null or p_offset<0 or p_offset>100000
    or (p_scope='project' and p_project_id is null)
    or (p_scope='document' and p_document_id is null)
    or (p_version_id is not null and p_scope<>'document') then
    raise exception 'Invalid document search' using errcode='22023';
  end if;
  with eligible as materialized (
    select d.id document_id,d.library_kind,v.id version_id,v.version_number,v.filename,v.file_type,
      v.storage_path,v.text_revision
    from public.documents d join public.document_versions v on v.document_id=d.id
    where d.archived_at is null and v.deleted_at is null
      and (case when p_version_id is null then v.id=d.current_version_id else v.id=p_version_id end)
      and public.workspace_matches(coalesce(p_workspace,'personal'),d.org_id)
      and case p_scope
        when 'project' then d.project_id=p_project_id
        when 'library' then d.project_id is null and d.workflow_id is null and d.library_kind='file' and d.user_id::text=p_user_id
        when 'templates' then d.project_id is null and d.workflow_id is null and d.library_kind='template' and d.user_id::text=p_user_id
        when 'document' then d.id=p_document_id
        else false end
      and public.document_text_access(d.id,p_user_id,p_user_email)
  ), coverage as (
    select count(*) total_versions,
      count(*) filter(where t.status='ready') indexed_versions,
      count(*) filter(where t.status='failed') failed_versions,
      count(*) filter(where t.status is null or t.status in ('pending','processing')) pending_versions,
      count(*) filter(where t.status='ready' and t.textless_page_count>0) versions_needing_ocr
    from eligible e left join public.document_version_texts t
      on t.version_id=e.version_id and t.source_revision=e.text_revision and t.extractor_version=1
  ), hits as (
    select e.*,t.text_content,strpos(lower(t.text_content),lower(p_query)) pos
    from public.document_version_texts t join eligible e on e.version_id=t.version_id and e.text_revision=t.source_revision
    where t.status='ready' and t.extractor_version=1 and lower(t.text_content) like
      '%'||replace(replace(replace(lower(p_query),'\','\\'),'%','\%'),'_','\_')||'%' escape '\'
    order by e.document_id,e.version_id limit page_limit+1 offset p_offset
  ), page as (
    select * from hits order by document_id,version_id limit page_limit
  )
  select jsonb_build_object('coverage',(select to_jsonb(coverage) from coverage),
    'next_offset',case when (select count(*) from hits)>page_limit then p_offset+page_limit else null end,
    'matches',coalesce((select jsonb_agg(jsonb_build_object(
      'document_id',document_id,'version_id',version_id,'version_number',version_number,
      'revision',text_revision,'filename',filename,'file_type',file_type,'storage_path',storage_path,
      'library_kind',library_kind,'start_char',pos-1,'end_char',pos-1+char_length(p_query),
      'excerpt_start_char',greatest(pos-161,0),
      'excerpt',substring(text_content from greatest(pos-160,1) for char_length(p_query)+320)
    ) order by document_id,version_id) from page),'[]'::jsonb)) into result;
  return result;
end;
$$;

create or replace function public.read_document_text(p_user_id text,p_user_email text,p_document_id uuid,p_version_id uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
  select jsonb_build_object('revision',v.text_revision,'status',coalesce(t.status,'pending'),
    'text',t.text_content,'textless_page_count',t.textless_page_count)
  from public.document_versions v left join public.document_version_texts t
    on t.version_id=v.id and t.source_revision=v.text_revision and t.extractor_version=1
  where v.id=p_version_id and v.document_id=p_document_id and v.deleted_at is null
    and public.document_text_access(p_document_id,p_user_id,p_user_email);
$$;

revoke all on function public.queue_document_text(uuid,boolean),public.document_text_revision_changed(),public.document_text_changed(),
  public.document_text_job_failed(),
  public.backfill_document_text(integer,boolean),public.publish_document_text(uuid,uuid,text,text,integer),
  public.document_text_access(uuid,text,text),public.find_document_text(text,text,text,text,text,uuid,uuid,uuid,integer,integer),
  public.read_document_text(text,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.queue_document_text(uuid,boolean),public.backfill_document_text(integer,boolean),
  public.publish_document_text(uuid,uuid,text,text,integer),public.document_text_access(uuid,text,text),
  public.find_document_text(text,text,text,text,text,uuid,uuid,uuid,integer,integer),
  public.read_document_text(text,text,uuid,uuid) to service_role;

-- Queue only a bounded first batch. The maintenance sweep resumes the rest.
select public.backfill_document_text(100,false);

-- Migration date: 2026-10-30
-- Cleanup must locate surviving references by key, not scan every live version.
create index if not exists document_versions_storage_path_idx
  on public.document_versions(storage_path) where deleted_at is null and storage_path is not null;
create index if not exists document_versions_pdf_storage_path_idx
  on public.document_versions(pdf_storage_path) where deleted_at is null and pdf_storage_path is not null;

-- Migration date: 2026-10-30
create or replace function public.organization_audit_actors(
  p_org_id uuid, p_actor_id uuid, p_search text default '',
  p_offset integer default 0, p_limit integer default 21
)
returns table(user_id uuid, email text, display_name text, profile_photo text)
language sql stable set search_path = public, pg_temp as $$
  -- Seek to the next distinct actor using the leading (org_id,user_id)
  -- index columns. DISTINCT ON would read every historical event first.
  with recursive actors as (
    (select a.user_id, a.user_email
     from public.audit_events a
     where a.org_id=p_org_id and a.user_id is not null and exists (
       select 1 from public.active_org_members m
       where m.org_id=p_org_id and m.user_id=p_actor_id and m.role in ('owner','admin')
     )
     order by a.user_id,a.created_at desc,a.id desc limit 1)
    union all
    select next_actor.user_id,next_actor.user_email
    from actors previous
    cross join lateral (
      select a.user_id,a.user_email from public.audit_events a
      where a.org_id=p_org_id and a.user_id>previous.user_id
      order by a.user_id,a.created_at desc,a.id desc limit 1
    ) next_actor
  ), identities as (
    select a.user_id, coalesce(nullif(btrim(p.email), ''), a.user_email) as email,
      nullif(btrim(p.display_name), '') as display_name, p.profile_photo,
      a.user_email as recorded_email
    from actors a left join public.user_profiles p on p.user_id = a.user_id
  )
  select i.user_id, i.email, i.display_name, i.profile_photo from identities i
  where strpos(lower(coalesce(i.display_name, '')), lower(left(coalesce(p_search, ''), 200))) > 0
    or strpos(lower(coalesce(i.email, '')), lower(left(coalesce(p_search, ''), 200))) > 0
    or strpos(lower(coalesce(i.recorded_email, '')), lower(left(coalesce(p_search, ''), 200))) > 0
  order by lower(coalesce(i.display_name, i.email, i.user_id::text)), i.user_id
  limit greatest(0, least(coalesce(p_limit, 21), 51))
  offset greatest(0, coalesce(p_offset, 0));
$$;

-- Migration date: 2026-11-01
-- The reverse of org_item_document_ids: the chats and reviews whose stored
-- references name one document, each with its project. Same reference
-- shapes, matched exactly: a chat message files[] object whose document_id
-- is the document's canonical text; a review document_ids array string,
-- object key or scalar string; a review row or row source by document_id.
create or replace function public.document_referencing_items(p_document_id uuid)
returns table(kind text,item_id uuid,project_id uuid) language sql stable set search_path=public as $$
  with refs as (
    select 'chat'::text kind,m.chat_id item_id from public.chat_messages m
      where m.files @> jsonb_build_array(jsonb_build_object('document_id',p_document_id::text))
    union select 'tabular_review',r.id from public.tabular_reviews r where r.document_ids ? p_document_id::text
    union select 'tabular_review',row.review_id from public.tabular_review_rows row where row.document_id=p_document_id
    union select 'tabular_review',row.review_id from public.tabular_review_row_sources source
      join public.tabular_review_rows row on row.id=source.row_id where source.document_id=p_document_id
  )
  select refs.kind,refs.item_id,case refs.kind when 'chat' then c.project_id else r.project_id end
  from refs
  left join public.chats c on refs.kind='chat' and c.id=refs.item_id
  left join public.tabular_reviews r on refs.kind='tabular_review' and r.id=refs.item_id;
$$;
revoke all on function public.document_referencing_items(uuid) from public,anon,authenticated;
grant execute on function public.document_referencing_items(uuid) to service_role;

-- Migration date: 2026-10-30
-- A keyed catalogue lookup. Keep the listing function for actual listings;
-- permission checks need at most one current item, not an entire organization.
create or replace function public.org_private_content_item(p_org_id uuid,p_kind text,p_item_id uuid)
returns table(kind text,item_id uuid,title text,user_id uuid)
language sql stable set search_path=public,pg_temp as $$
  select 'project',p.id,p.name,p.user_id from public.projects p
    where p_kind='project' and p.id=p_item_id and p.org_id=p_org_id and p.archived_at is null and p.visibility='private'
  union all select 'workflow',w.id,w.title,w.user_id from public.workflows w
    where p_kind='workflow' and w.id=p_item_id and w.org_id=p_org_id and w.archived_at is null and w.visibility='private'
  union all select 'chat',c.id,c.title,c.user_id from public.chats c
    where p_kind='chat' and c.id=p_item_id and c.org_id=p_org_id and c.archived_at is null and c.project_id is null
  union all select 'tabular_review',r.id,r.title,r.user_id from public.tabular_reviews r
    where p_kind='tabular_review' and r.id=p_item_id and r.org_id=p_org_id and r.archived_at is null and r.project_id is null
  union all select 'document',d.id,coalesce(v.filename,'Untitled document'),d.user_id
    from public.documents d left join public.document_versions v on v.id=d.current_version_id and v.deleted_at is null
    where p_kind='document' and d.id=p_item_id and d.org_id=p_org_id and d.archived_at is null and d.project_id is null and d.workflow_id is null;
$$;
revoke all on function public.org_private_content_item(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.org_private_content_item(uuid,text,uuid) to service_role;

create or replace function public.org_private_access_role(p_org_id uuid,p_kind text,p_item_id uuid,p_user_id text)
returns text language sql stable set search_path=public,pg_temp as $$
  select 'viewer'::text where exists (
    select 1 from public.org_private_content_access a
    join public.org_private_content_item(p_org_id,a.kind,a.item_id) item on item.kind=a.kind and item.item_id=a.item_id
    where a.org_id=p_org_id and a.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end) and a.kind=p_kind and a.item_id=p_item_id
      and public.can_access_org_private_content(p_org_id,a.user_id)
  );
$$;

create or replace function public.org_private_document_access(p_org_id uuid,p_document_id uuid,p_user_id text)
returns boolean language sql stable set search_path=public,pg_temp as $$
  -- Anchored on the document: the items that can carry it (its project or
  -- workflow, the chats/reviews referencing it and their projects) are
  -- looked up by key, then matched against the caller's opened items by
  -- primary key. Same answer as testing the document against every opened
  -- item's full org_item_document_ids list.
  select exists(select 1 from public.documents d where d.id=p_document_id and d.org_id=p_org_id
    and d.archived_at is null and (
      public.org_private_access_role(p_org_id,'document',d.id,p_user_id) is not null
      or exists(select 1 from (
          select 'project'::text kind,d.project_id item_id
          union all select 'workflow',d.workflow_id
          union all select ref.kind,ref.item_id from public.document_referencing_items(d.id) ref
          union all select 'project',ref.project_id from public.document_referencing_items(d.id) ref
        ) holder
        join public.org_private_content_access a on a.org_id=p_org_id
          and a.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
          and a.kind=holder.kind and a.item_id=holder.item_id
        join public.org_private_content_item(p_org_id,a.kind,a.item_id) item on item.kind=a.kind and item.item_id=a.item_id
        where public.can_access_org_private_content(p_org_id,a.user_id))
    ));
$$;

create or replace function public.list_org_private_content_access(p_org_ids uuid[],p_user_id text,p_offset integer default 0)
returns table(kind text,item_id uuid) language sql stable set search_path=public,pg_temp as $$
  select a.kind,a.item_id from public.org_private_content_access a
    join lateral public.org_private_content_item(a.org_id,a.kind,a.item_id) item on item.kind=a.kind and item.item_id=a.item_id
    where a.org_id=any(p_org_ids) and a.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
      and public.can_access_org_private_content(a.org_id,a.user_id)
    order by a.org_id,a.kind,a.item_id limit 500 offset greatest(0,p_offset);
$$;

-- Migration date: 2026-10-30
-- Walk forward from the item to its references, then verify existence by PK.
-- Never enumerate unrelated platform documents to ask whether each is linked.
create or replace function public.org_item_document_ids(p_kind text,p_item_id uuid)
returns table(document_id uuid) language sql stable set search_path=public as $$
  with item_chats as materialized (
    select c.id from public.chats c where p_kind='project' and c.project_id=p_item_id
    union all select p_item_id where p_kind='chat'
  ), item_reviews as materialized (
    select r.id,r.document_ids from public.tabular_reviews r
    where (p_kind='project' and r.project_id=p_item_id) or (p_kind='tabular_review' and r.id=p_item_id)
  ), references_raw as (
    select d.id::text id from public.documents d where p_kind='project' and d.project_id=p_item_id
    union all select d.id::text from public.documents d where p_kind='workflow' and d.workflow_id=p_item_id
    union all select f.value->>'document_id'
      from item_chats c join public.chat_messages m on m.chat_id=c.id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(m.files)='array' then m.files else '[]'::jsonb end) f
      where jsonb_typeof(f.value->'document_id')='string'
    union all select value #>> '{}' from item_reviews r
      cross join lateral jsonb_array_elements(case when jsonb_typeof(r.document_ids)='array' then r.document_ids else '[]'::jsonb end) j(value)
      where jsonb_typeof(value)='string'
    -- The historical ? predicate also recognized object keys and a scalar
    -- string. Preserve those legacy shapes without accepting malformed UUIDs.
    union all select key from item_reviews r cross join lateral jsonb_object_keys(
      case when jsonb_typeof(r.document_ids)='object' then r.document_ids else '{}'::jsonb end) j(key)
    union all select r.document_ids #>> '{}' from item_reviews r where jsonb_typeof(r.document_ids)='string'
    union all select row.document_id::text from item_reviews r join public.tabular_review_rows row on row.review_id=r.id
    union all select source.document_id::text from item_reviews r join public.tabular_review_rows row on row.review_id=r.id
      join public.tabular_review_row_sources source on source.row_id=row.id
  ), reference_ids as (
    select distinct case when id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then id::uuid end id
    from references_raw
  )
  select d.id from reference_ids ref
  cross join lateral (
    select existing.id from public.documents existing where existing.id=ref.id offset 0
  ) d;
$$;

create or replace function public.org_members_departure_items(p_org_id uuid,p_user_ids uuid[])
returns table(kind text,item_id uuid,title text,disposition text)
language sql stable set search_path = public as $$
  with roots as (
select 'project'::text kind,item.id item_id,
    case when item.visibility='organization' then item.name else null::text end title,
    case when (item.visibility='organization' or exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.projects item where item.id in (
      -- Only items a departing member created or co-owns can be roots; the
      -- conditions below are evaluated for those, not every org project.
      -- Per departing member, a lookup by creator (user_id index); the
      -- organization is checked on the few rows found, never scanned.
      select p.id from unnest(p_user_ids) leaver(id)
        cross join lateral (select own.id,own.org_id from public.projects own where own.user_id=leaver.id offset 0) p
        where p.org_id=p_org_id
      union select g.project_id from unnest(p_user_ids) leaver(id) join public.project_org_access_overrides g on g.user_id=leaver.id
        join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id
        where g.role='owner')
    and item.org_id=p_org_id and item.archived_at is null

    and (item.user_id=any(p_user_ids) or exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.project_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.project_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'workflow'::text kind,item.id item_id,
    case when item.visibility='organization' then item.title else null::text end title,
    case when (item.visibility='organization' or exists (select 1 from public.workflow_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.workflow_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.workflows item where item.id in (
      select w.id from unnest(p_user_ids) leaver(id)
        cross join lateral (select own.id,own.org_id from public.workflows own where own.user_id=leaver.id offset 0) w
        where w.org_id=p_org_id
      union select g.workflow_id from unnest(p_user_ids) leaver(id) join public.workflow_org_access_overrides g on g.user_id=leaver.id
        join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id
        where g.role='owner')
    and item.org_id=p_org_id and item.archived_at is null

    and (item.user_id=any(p_user_ids) or exists (select 1 from public.workflow_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.workflow_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.workflow_org_access_overrides g join public.org_members holder on holder.user_id=g.user_id and holder.org_id=p_org_id where g.workflow_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'chat'::text kind,item.id item_id,
    null::text title,
    case when (exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.chats item where item.id in (
      select c.id from unnest(p_user_ids) leaver(id)
        cross join lateral (select own.id,own.org_id from public.chats own where own.user_id=leaver.id offset 0) c
        where c.org_id=p_org_id
      union select g.chat_id from unnest(p_user_ids) leaver(id) join public.user_profiles profile on profile.user_id=leaver.id
        join public.chat_access_grants g on g.email=lower(profile.email)
        join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id
        where profile.email is not null and btrim(profile.email)<>'' and g.role='owner')
    and item.org_id=p_org_id and item.archived_at is null
    and item.project_id is null
    and (item.user_id=any(p_user_ids) or exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.chat_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.chat_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
 union all
select 'tabular_review'::text kind,item.id item_id,
    null::text title,
    case when (exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role in ('owner','editor','viewer') and not (holder.user_id = any(p_user_ids)))) then 'transfer' else 'archive' end disposition
  from public.tabular_reviews item where item.id in (
      select r.id from unnest(p_user_ids) leaver(id)
        cross join lateral (select own.id,own.org_id from public.tabular_reviews own where own.user_id=leaver.id offset 0) r
        where r.org_id=p_org_id
      union select g.tabular_review_id from unnest(p_user_ids) leaver(id) join public.user_profiles profile on profile.user_id=leaver.id
        join public.tabular_review_access_grants g on g.email=lower(profile.email)
        join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id
        where profile.email is not null and btrim(profile.email)<>'' and g.role='owner')
    and item.org_id=p_org_id and item.archived_at is null
    and item.project_id is null
    and (item.user_id=any(p_user_ids) or exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role='owner' and holder.user_id = any(p_user_ids)))
    and not exists (select 1 from public.org_members m where m.org_id=p_org_id and m.user_id=item.user_id and not(m.user_id=any(p_user_ids)))
    and not exists (select 1 from public.tabular_review_access_grants g join public.user_profiles profile on lower(profile.email)=g.email and profile.email is not null and btrim(profile.email)<>'' join public.org_members holder on holder.user_id=profile.user_id and holder.org_id=p_org_id where g.tabular_review_id=item.id and g.role='owner' and not (holder.user_id = any(p_user_ids)))
  ), retained_documents as materialized (
    -- Start from the departing members' standalone documents (few) and look
    -- up who references each one, instead of expanding every chat message
    -- and review row in the organization. A reference counts when its chat
    -- or review is retained: live in this org, its project not archived, and
    -- neither it nor its project archived by this departure.
    select distinct d.id document_id
    from public.documents d
    cross join lateral public.document_referencing_items(d.id) ref
    left join public.chats c on ref.kind='chat' and c.id=ref.item_id
    left join public.tabular_reviews tr on ref.kind='tabular_review' and tr.id=ref.item_id
    where d.org_id=p_org_id and d.user_id=any(p_user_ids)
      and d.project_id is null and d.workflow_id is null and d.archived_at is null
      and case ref.kind when 'chat' then c.org_id=p_org_id and c.archived_at is null
        else tr.org_id=p_org_id and tr.archived_at is null end
      and not exists(select 1 from public.projects p where p.id=ref.project_id and p.archived_at is not null)
      and not exists(select 1 from roots r where r.kind=ref.kind and r.item_id=ref.item_id and r.disposition='archive')
      and (ref.project_id is null or not exists(select 1 from roots r where r.kind='project' and r.item_id=ref.project_id and r.disposition='archive'))
  ), documents as (
    select 'document'::text kind,d.id item_id,null::text title,
      case when d.id in (select document_id from retained_documents) then 'transfer' else 'archive' end disposition
    from public.documents d where d.org_id=p_org_id and d.user_id=any(p_user_ids)
      and d.project_id is null and d.workflow_id is null and d.archived_at is null
  ) select * from roots union all select * from documents;
$$;

-- Migration date: 2026-10-30
-- Candidate ids are a union of indexed ownership/membership/grant lookups.
-- The final access ladder is still authoritative; candidates only avoid
-- asking it about projects that cannot possibly be visible to this actor.
create index if not exists org_private_content_access_actor_kind_idx
  on public.org_private_content_access(user_id,kind,org_id,item_id);
create or replace function public.project_list_access(p_user_id text,p_user_email text,p_workspace text default null)
returns table(project_id uuid,role text) language sql stable set search_path=public,pg_temp as $$
  with actor as materialized (
    select case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end id,
      nullif(lower(p_user_email),'') email
  ), candidates as materialized (
    select p.id from public.projects p where p.user_id=(select id from actor)
    -- Membership alone reaches only what the ladder can grant a member:
    -- public projects for everyone, every project for an org Owner (private
    -- and ownerless ones), and per-member overrides. Another member's private
    -- project is never a candidate unless one of those facts holds.
    union select p.id from public.org_members m join public.projects p on p.org_id=m.org_id and p.visibility='organization' where m.user_id=(select id from actor)
    union select p.id from public.org_members m join public.projects p on p.org_id=m.org_id where m.user_id=(select id from actor) and m.role='owner'
    union select o.project_id from public.project_org_access_overrides o where o.user_id=(select id from actor)
    union select g.project_id from public.project_access_grants g where g.email=(select email from actor)
    union select a.item_id from public.org_private_content_access a where a.user_id=(select id from actor) and a.kind='project'
  ), verdicts as materialized (
    select p.id,public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) role
    from candidates c cross join lateral (select item.* from public.projects item where item.id=c.id offset 0) p
    where case when p_workspace is null then true when p_workspace='personal' then p.org_id is null else p.org_id=p_workspace::uuid end
  ) select id,role from verdicts where role is not null;
$$;
revoke all on function public.project_list_access(text,text,text) from public,anon,authenticated;
grant execute on function public.project_list_access(text,text,text) to service_role;

create or replace function public.get_projects_overview(
  p_user_id text,
  p_user_email text default null
)
returns table (
  id uuid,
  user_id text,
  org_id uuid,
  access_scope text,
  organization_name text,
  name text,
  cm_number text,
  practice text,
  created_at timestamptz,
  updated_at timestamptz,
  is_owner boolean,
  owner_display_name text,
  owner_email text,
  access_role text,
  document_count integer,
  chat_count integer,
  review_count integer
)
language sql
stable
set search_path=public,pg_temp
as $$
  with visible_projects as (
    select p.*, access.role as list_access_role
    from public.project_list_access(p_user_id,p_user_email,null) access
    join public.projects p on p.id=access.project_id
    where true
  ),
  document_counts as (
    select d.project_id, count(*)::integer as document_count
    from public.documents d
    where d.project_id in (select vp.id from visible_projects vp)
    group by d.project_id
  ),
  chat_counts as (
    select c.project_id, count(*)::integer as chat_count
    from public.chats c
    where c.project_id in (select vp.id from visible_projects vp)
    group by c.project_id
  ),
  review_counts as (
    select tr.project_id, count(*)::integer as review_count
    from public.tabular_reviews tr
    where tr.project_id in (select vp.id from visible_projects vp)
    group by tr.project_id
  )
  select
    vp.id,
    vp.user_id::text as user_id,
    vp.org_id,
    public.project_access_scope(vp.id, vp.org_id, vp.visibility) as access_scope,
    (
      select nullif(trim(o.name), '')
      from public.organizations o
      where o.id = vp.org_id
    ) as organization_name,
    vp.name,
    vp.cm_number,
    vp.practice,
    vp.created_at,
    vp.updated_at,
    coalesce(vp.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end), false) as is_owner,
    nullif(trim(up.display_name), '') as owner_display_name,
    -- Populated at last. The column has always been declared and always
    -- returned NULL, so the UI's "ask the project admin" line had no address
    -- to render and silently collapsed to nothing.
    up.email as owner_email,
    vp.list_access_role as access_role,
    coalesce(dc.document_count, 0) as document_count,
    coalesce(cc.chat_count, 0) as chat_count,
    coalesce(rc.review_count, 0) as review_count
  from visible_projects vp
  left join public.user_profiles up
    on up.user_id = vp.user_id
  left join document_counts dc
    on dc.project_id = vp.id
  left join chat_counts cc
    on cc.project_id = vp.id
  left join review_counts rc
    on rc.project_id = vp.id
  order by vp.created_at desc;
$$;

drop function if exists public.get_projects_overview(text,text,text,integer,integer,text,text,text,text,text,text);
create or replace function public.get_projects_overview(
  p_user_id text,
  p_user_email text,
  p_scope text,
  p_limit integer,
  p_offset integer,
  p_search_term text,
  p_sort_key text,
  p_sort_direction text,
  p_practice text,
  p_owner_user_id text,
  p_workspace text default null,
  p_participating_only boolean default false
)
returns table (
  id uuid,
  user_id text,
  org_id uuid,
  access_scope text,
  organization_name text,
  name text,
  cm_number text,
  practice text,
  created_at timestamptz,
  updated_at timestamptz,
  is_owner boolean,
  owner_display_name text,
  owner_email text,
  access_role text,
  document_count integer,
  chat_count integer,
  review_count integer
)
language sql
stable
set search_path=public,pg_temp
as $$
  with visible_projects as (
    select p.*, access.role as list_access_role
    from public.project_list_access(p_user_id,p_user_email,p_workspace) access
    join public.projects p on p.id=access.project_id
    where (
        p_participating_only is not true
        or p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        or (p.org_id is null and exists (
          select 1 from public.project_access_grants participation
          where participation.project_id=p.id and participation.email=lower(trim(p_user_email))
        ))
        or (p.org_id is not null and exists (
          select 1 from public.project_org_access_overrides participation
          where participation.project_id=p.id
            and participation.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
            and participation.role in ('owner','editor','viewer')
        ))
      )
      and public.workspace_matches(p_workspace, p.org_id)
      and (
        coalesce(p_scope, 'all') = 'all'
        or (p_scope = 'mine' and p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end))
        or (p_scope = 'shared' and (p.user_id is null or p.user_id::text <> p_user_id))
        or (
          p_scope = 'collaborative'
          and (
            p.user_id is null
            or p.user_id::text <> p_user_id
            or public.project_access_scope(p.id, p.org_id, p.visibility) <> 'private'
          )
        )
        or (
          p_scope = 'private'
          and p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
          and public.project_access_scope(p.id, p.org_id, p.visibility) = 'private'
        )
        -- The Public and Private tabs: public is open to the whole
        -- organization; everything else, shared with individuals or not, is
        -- private.
        or (
          p_scope = 'public'
          and public.project_access_scope(p.id, p.org_id, p.visibility) = 'organization'
        )
        or (
          p_scope = 'nonpublic'
          and public.project_access_scope(p.id, p.org_id, p.visibility) <> 'organization'
        )
      )
      and (
        p_search_term is null
        or p_search_term = ''
        or lower(coalesce(p.name, '')) like
          '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          escape '\'
        or lower(coalesce(p.cm_number, '')) like
          '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          escape '\'
        or lower(coalesce(p.practice, '')) like
          '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          escape '\'
      )
      and (p_practice is null or p.practice = p_practice)
      and (p_owner_user_id is null or p.user_id = (case when p_owner_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_owner_user_id::uuid end))
  ),
  -- Page first. Counts are computed for every visible project only when the
  -- caller sorts by one (it orders the whole list); otherwise only for the
  -- page's rows. CASE evaluates a count subquery only when its key is chosen.
  page as materialized (
    select * from (
      select vp.*,
        case when p_sort_key = 'files' then (select count(*)::integer from public.documents d where d.project_id = vp.id) end as sort_document_count,
        case when p_sort_key = 'chats' then (select count(*)::integer from public.chats c where c.project_id = vp.id) end as sort_chat_count,
        case when p_sort_key = 'reviews' then (select count(*)::integer from public.tabular_reviews tr where tr.project_id = vp.id) end as sort_review_count
      from visible_projects vp
    ) vp
    order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(vp.name, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(vp.name, '')) else null end desc,
    case when p_sort_key = 'cm' and p_sort_direction = 'asc' then lower(coalesce(vp.cm_number, '')) else null end asc,
    case when p_sort_key = 'cm' and p_sort_direction = 'desc' then lower(coalesce(vp.cm_number, '')) else null end desc,
    case when p_sort_key = 'files' and p_sort_direction = 'asc' then vp.sort_document_count else null end asc,
    case when p_sort_key = 'files' and p_sort_direction = 'desc' then vp.sort_document_count else null end desc,
    case when p_sort_key = 'chats' and p_sort_direction = 'asc' then vp.sort_chat_count else null end asc,
    case when p_sort_key = 'chats' and p_sort_direction = 'desc' then vp.sort_chat_count else null end desc,
    case when p_sort_key = 'reviews' and p_sort_direction = 'asc' then vp.sort_review_count else null end asc,
    case when p_sort_key = 'reviews' and p_sort_direction = 'desc' then vp.sort_review_count else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then vp.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then vp.created_at else null end desc,
    case when p_sort_key = 'updated' and p_sort_direction = 'asc' then vp.updated_at else null end asc,
    case when p_sort_key = 'updated' and p_sort_direction = 'desc' then vp.updated_at else null end desc,
    vp.created_at desc,
    vp.id asc
    limit greatest(coalesce(p_limit, 20), 1)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select
    vp.id,
    vp.user_id::text as user_id,
    vp.org_id,
    public.project_access_scope(vp.id, vp.org_id, vp.visibility) as access_scope,
    (
      select nullif(trim(o.name), '')
      from public.organizations o
      where o.id = vp.org_id
    ) as organization_name,
    vp.name,
    vp.cm_number,
    vp.practice,
    vp.created_at,
    vp.updated_at,
    coalesce(vp.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end), false) as is_owner,
    nullif(trim(up.display_name), '') as owner_display_name,
    -- Populated at last. The column has always been declared and always
    -- returned NULL, so the UI's "ask the project admin" line had no address
    -- to render and silently collapsed to nothing.
    up.email as owner_email,
    vp.list_access_role as access_role,
    coalesce(vp.sort_document_count, (select count(*)::integer from public.documents d where d.project_id = vp.id)) as document_count,
    coalesce(vp.sort_chat_count, (select count(*)::integer from public.chats c where c.project_id = vp.id)) as chat_count,
    coalesce(vp.sort_review_count, (select count(*)::integer from public.tabular_reviews tr where tr.project_id = vp.id)) as review_count
  from page vp
  left join public.user_profiles up
    on up.user_id = vp.user_id
  order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(vp.name, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(vp.name, '')) else null end desc,
    case when p_sort_key = 'cm' and p_sort_direction = 'asc' then lower(coalesce(vp.cm_number, '')) else null end asc,
    case when p_sort_key = 'cm' and p_sort_direction = 'desc' then lower(coalesce(vp.cm_number, '')) else null end desc,
    case when p_sort_key = 'files' and p_sort_direction = 'asc' then vp.sort_document_count else null end asc,
    case when p_sort_key = 'files' and p_sort_direction = 'desc' then vp.sort_document_count else null end desc,
    case when p_sort_key = 'chats' and p_sort_direction = 'asc' then vp.sort_chat_count else null end asc,
    case when p_sort_key = 'chats' and p_sort_direction = 'desc' then vp.sort_chat_count else null end desc,
    case when p_sort_key = 'reviews' and p_sort_direction = 'asc' then vp.sort_review_count else null end asc,
    case when p_sort_key = 'reviews' and p_sort_direction = 'desc' then vp.sort_review_count else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then vp.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then vp.created_at else null end desc,
    case when p_sort_key = 'updated' and p_sort_direction = 'asc' then vp.updated_at else null end asc,
    case when p_sort_key = 'updated' and p_sort_direction = 'desc' then vp.updated_at else null end desc,
    vp.created_at desc,
    vp.id asc;
$$;
revoke all on function public.get_projects_overview(text,text,text,integer,integer,text,text,text,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.get_projects_overview(text,text,text,integer,integer,text,text,text,text,text,text,boolean) to service_role;


create or replace function public.get_project_ids_overview(
  p_user_id text,
  p_user_email text,
  p_scope text,
  p_search_term text,
  p_practice text,
  p_owner_user_id text,
  p_limit integer,
  p_offset integer,
  p_workspace text default null
)
returns table (
  id uuid,
  user_id text
)
language sql
stable
set search_path=public,pg_temp
as $$
  select p.id, p.user_id::text as user_id
  from public.project_list_access(p_user_id,p_user_email,p_workspace) access
    join public.projects p on p.id=access.project_id
  where true
    and public.workspace_matches(p_workspace, p.org_id)
    and (
      coalesce(p_scope, 'all') = 'all'
      or (p_scope = 'mine' and p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end))
      or (p_scope = 'shared' and (p.user_id is null or p.user_id::text <> p_user_id))
      or (
        p_scope = 'collaborative'
        and (
          p.user_id is null
          or p.user_id::text <> p_user_id
          or public.project_access_scope(p.id, p.org_id, p.visibility) <> 'private'
        )
      )
      or (
        p_scope = 'private'
        and p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        and public.project_access_scope(p.id, p.org_id, p.visibility) = 'private'
      )
      -- The Public and Private tabs: public is open to the whole
      -- organization; everything else, shared with individuals or not, is
      -- private.
      or (
        p_scope = 'public'
        and public.project_access_scope(p.id, p.org_id, p.visibility) = 'organization'
      )
      or (
        p_scope = 'nonpublic'
        and public.project_access_scope(p.id, p.org_id, p.visibility) <> 'organization'
      )
    )
    and (
      p_search_term is null
      or p_search_term = ''
      or lower(coalesce(p.name, '')) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
      or lower(coalesce(p.cm_number, '')) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
      or lower(coalesce(p.practice, '')) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
    )
    and (p_practice is null or p.practice = p_practice)
    and (p_owner_user_id is null or p.user_id = (case when p_owner_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_owner_user_id::uuid end))
  order by p.created_at desc, p.id asc
  limit greatest(coalesce(p_limit, 1000), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.get_project_filter_options(
  p_user_id text,
  p_user_email text default null,
  p_workspace text default null
)
returns table (practices text[], owners jsonb)
language sql
stable
set search_path=public,pg_temp
as $$
  with visible_projects as (
    select p.user_id, nullif(trim(p.practice), '') as practice
    from public.project_list_access(p_user_id,p_user_email,p_workspace) access
    join public.projects p on p.id=access.project_id
    where true
      and public.workspace_matches(p_workspace, p.org_id)
  ),
  distinct_owners as (
    -- NULL is not an owner. A project whose creator's account was deleted
    -- carries user_id = NULL (on delete set null), and emitting it here put
    -- an option with value null in the owner dropdown -- selecting which made
    -- `p_owner_user_id is null or ...` true for EVERY row, so the filter
    -- silently turned itself off instead of filtering.
    select distinct vp.user_id
    from visible_projects vp
    where vp.user_id is not null
  ),
  owner_options as (
    select
      o.user_id,
      case
        when o.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end) then 'Me'
        else coalesce(
          nullif(trim(up.display_name), ''),
          nullif(trim(up.email), ''),
          'Shared'
        )
      end as label
    from distinct_owners o
    left join public.user_profiles up
      on up.user_id = o.user_id
  )
  select
    coalesce(
      (select array_agg(distinct practice order by practice)
       from visible_projects
       where practice is not null),
      array[]::text[]
    ) as practices,
    coalesce(
      (select jsonb_agg(
          jsonb_build_object('value', user_id, 'label', label)
          order by label, user_id
       ) from owner_options),
      '[]'::jsonb
    ) as owners;
$$;

create or replace function public.get_project_summaries(
  p_user_id text,
  p_user_email text,
  p_limit integer,
  p_offset integer,
  p_workspace text default null
)
returns table (
  id uuid,
  user_id text,
  name text,
  created_at timestamptz,
  updated_at timestamptz,
  is_owner boolean
)
language sql
stable
set search_path=public,pg_temp
as $$
  select
    p.id,
    p.user_id::text as user_id,
    p.name,
    p.created_at,
    p.updated_at,
    coalesce(p.user_id = (case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end), false) as is_owner
  from public.project_list_access(p_user_id,p_user_email,p_workspace) access
    join public.projects p on p.id=access.project_id
  where true
    and public.workspace_matches(p_workspace, p.org_id)
  order by p.updated_at desc, p.created_at desc, p.id asc
  limit greatest(coalesce(p_limit, 11), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

-- Migration date: 2026-10-30
create or replace function public.review_list_access(p_user_id text,p_user_email text,p_project_id text,p_workspace text)
returns table(review_id uuid,role text) language sql stable set search_path=public,pg_temp as $$
  with actor as materialized (
    select case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end id,
      nullif(lower(p_user_email),'') email,
      case when p_project_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_project_id::uuid end project_id
  ), project_roles as materialized (
    -- A requested project is one PK lookup, not an all-projects permission scan.
    select p.id project_id,public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) role
      from public.projects p where p.id=(select project_id from actor)
    union all
    select * from public.project_list_access(p_user_id,p_user_email,p_workspace) where p_project_id is null
  ), candidates as materialized (
    select r.id from project_roles p join public.tabular_reviews r on r.project_id=p.project_id where p.role is not null
    union select r.id from public.tabular_reviews r where p_project_id is null and r.user_id=(select id from actor)
    union select g.tabular_review_id from public.tabular_review_access_grants g where p_project_id is null and g.email=(select email from actor)
    union select a.item_id from public.org_private_content_access a where p_project_id is null and a.user_id=(select id from actor) and a.kind='tabular_review'
  ), verdicts as materialized (
    select r.id,case when r.project_id is not null then p.role
      else public.review_access_role(r.id,r.user_id,r.project_id,r.org_id,p_user_id,p_user_email) end role
    from candidates c
    cross join lateral (select item.* from public.tabular_reviews item where item.id=c.id offset 0) r
    left join project_roles p on p.project_id=r.project_id
    where r.archived_at is null and public.org_is_active(r.org_id)
      and case when p_workspace is null then true when p_workspace='personal' then r.org_id is null else r.org_id=p_workspace::uuid end
  ) select id,role from verdicts where role is not null;
$$;
revoke all on function public.review_list_access(text,text,text,text) from public,anon,authenticated;
grant execute on function public.review_list_access(text,text,text,text) to service_role;

create or replace function public.get_tabular_reviews_overview(
  p_user_id text,
  p_user_email text,
  p_project_id text,
  p_scope text,
  p_limit integer,
  p_offset integer,
  p_search_term text,
  p_sort_key text,
  p_sort_direction text,
  p_workspace text default null,
  p_owner_user_id text default null
)
returns table (
  id uuid,
  project_id uuid,
  user_id text,
  title text,
  columns_config jsonb,
  document_ids jsonb,
  workflow_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  is_owner boolean,
  access_role text,
  document_count integer
)
language sql
stable
set search_path=public,pg_temp
as $$
  with visible_reviews as (
    select tr.*,access.role as list_access_role
    from public.review_list_access(p_user_id,p_user_email,p_project_id,p_workspace) access
    join public.tabular_reviews tr on tr.id=access.review_id
    where (p_project_id is null or tr.project_id = (case when p_project_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_project_id::uuid end))
      and public.workspace_matches(p_workspace, tr.org_id)
      and (p_owner_user_id is null or tr.user_id = (case when p_owner_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_owner_user_id::uuid end))
      and (
        coalesce(p_scope, 'all') = 'all'
        or (p_scope = 'in-project' and tr.project_id is not null)
        or (p_scope = 'standalone' and tr.project_id is null)
      )
      and (
        p_search_term is null
        or p_search_term = ''
        or lower(tr.title) like
          '%' ||
          replace(
            replace(
              replace(lower(p_search_term), '\', '\\'),
              '%',
              '\%'
            ),
            '_',
            '\_'
          ) ||
          '%'
          escape '\'
      )
  ),
  -- Page first. Document counts are computed for every visible review only
  -- when the caller sorts by them; otherwise only for the page's rows.
  page as materialized (
    select * from (
      select vr.*,
        case when p_sort_key = 'documents' then case
          when jsonb_typeof(vr.document_ids) = 'array'
            then (
              select count(distinct doc_id.value)::integer
              from jsonb_array_elements_text(vr.document_ids) as doc_id(value)
            )
          else (
            select count(distinct tc.document_id)::integer
            from public.tabular_cells tc
            where tc.review_id = vr.id
          )
        end end as sort_document_count
      from visible_reviews vr
    ) vr
    order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(vr.title, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(vr.title, '')) else null end desc,
    case when p_sort_key = 'columns' and p_sort_direction = 'asc' then jsonb_array_length(coalesce(vr.columns_config, '[]'::jsonb)) else null end asc,
    case when p_sort_key = 'columns' and p_sort_direction = 'desc' then jsonb_array_length(coalesce(vr.columns_config, '[]'::jsonb)) else null end desc,
    case when p_sort_key = 'documents' and p_sort_direction = 'asc' then vr.sort_document_count else null end asc,
    case when p_sort_key = 'documents' and p_sort_direction = 'desc' then vr.sort_document_count else null end desc,
    case when p_sort_key = 'updated' and p_sort_direction = 'asc' then coalesce(vr.updated_at, vr.created_at) else null end asc,
    case when p_sort_key = 'updated' and p_sort_direction = 'desc' then coalesce(vr.updated_at, vr.created_at) else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then vr.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then vr.created_at else null end desc,
    vr.created_at desc,
    vr.id asc
    limit greatest(coalesce(p_limit, 20), 1)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select
    vr.id,
    vr.project_id,
    vr.user_id::text as user_id,
    vr.title,
    vr.columns_config,
    vr.document_ids,
    vr.workflow_id,
    vr.created_at,
    vr.updated_at,
    coalesce(vr.user_id::text = p_user_id, false) as is_owner,
    vr.list_access_role as access_role,
    coalesce(vr.sort_document_count, case
          when jsonb_typeof(vr.document_ids) = 'array'
            then (
              select count(distinct doc_id.value)::integer
              from jsonb_array_elements_text(vr.document_ids) as doc_id(value)
            )
          else (
            select count(distinct tc.document_id)::integer
            from public.tabular_cells tc
            where tc.review_id = vr.id
          )
        end) as document_count
  from page vr
  order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(vr.title, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(vr.title, '')) else null end desc,
    case when p_sort_key = 'columns' and p_sort_direction = 'asc' then jsonb_array_length(coalesce(vr.columns_config, '[]'::jsonb)) else null end asc,
    case when p_sort_key = 'columns' and p_sort_direction = 'desc' then jsonb_array_length(coalesce(vr.columns_config, '[]'::jsonb)) else null end desc,
    case when p_sort_key = 'documents' and p_sort_direction = 'asc' then vr.sort_document_count else null end asc,
    case when p_sort_key = 'documents' and p_sort_direction = 'desc' then vr.sort_document_count else null end desc,
    case when p_sort_key = 'updated' and p_sort_direction = 'asc' then coalesce(vr.updated_at, vr.created_at) else null end asc,
    case when p_sort_key = 'updated' and p_sort_direction = 'desc' then coalesce(vr.updated_at, vr.created_at) else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then vr.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then vr.created_at else null end desc,
    vr.created_at desc,
    vr.id asc;
$$;

create or replace function public.get_tabular_review_ids_overview(
  p_user_id text,
  p_user_email text,
  p_project_id text,
  p_scope text,
  p_search_term text,
  p_limit integer,
  p_offset integer,
  p_workspace text default null,
  p_owner_user_id text default null
)
returns table (
  id uuid,
  user_id text
)
language sql
stable
set search_path=public,pg_temp
as $$
  select tr.id, tr.user_id::text as user_id
  from public.review_list_access(p_user_id,p_user_email,p_project_id,p_workspace) access
    join public.tabular_reviews tr on tr.id=access.review_id
  where (p_project_id is null or tr.project_id = (case when p_project_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_project_id::uuid end))
    and public.workspace_matches(p_workspace, tr.org_id)
    and (p_owner_user_id is null or tr.user_id = (case when p_owner_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_owner_user_id::uuid end))
    and (
      coalesce(p_scope, 'all') = 'all'
      or (p_scope = 'in-project' and tr.project_id is not null)
      or (p_scope = 'standalone' and tr.project_id is null)
    )
    and (
      p_search_term is null
      or p_search_term = ''
      or lower(tr.title) like
        '%' ||
        replace(
          replace(
            replace(lower(p_search_term), '\', '\\'),
            '%',
            '\%'
          ),
          '_',
          '\_'
        ) ||
        '%'
        escape '\'
    )
  order by tr.created_at desc, tr.id asc
  limit greatest(coalesce(p_limit, 1000), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

-- Migration date: 2026-10-30
create index if not exists workflow_shares_lower_email_idx on public.workflow_shares(lower(shared_with_email));
create or replace function public.workflow_list_access(p_user_id text,p_user_email text,p_workspace text default null)
returns table(workflow_id uuid,role text) language sql stable set search_path=public,pg_temp as $$
  with actor as materialized (
    select case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end id,
      nullif(lower(p_user_email),'') email
  ), candidates as materialized (
    select w.id from public.workflows w where w.user_id=(select id from actor)
    -- As for projects: public workflows, all of them for an org Owner, and
    -- per-member overrides; never another member's private workflow.
    union select w.id from public.org_members m join public.workflows w on w.org_id=m.org_id and w.visibility='organization' where m.user_id=(select id from actor)
    union select w.id from public.org_members m join public.workflows w on w.org_id=m.org_id where m.user_id=(select id from actor) and m.role='owner'
    union select o.workflow_id from public.workflow_org_access_overrides o where o.user_id=(select id from actor)
    union select g.workflow_id from public.workflow_shares g where lower(g.shared_with_email)=(select email from actor)
    union select a.item_id from public.org_private_content_access a where a.user_id=(select id from actor) and a.kind='workflow'
  ), verdicts as materialized (
    select w.id,public.workflow_access_role(w.id,w.user_id,w.org_id,p_user_id,p_user_email) role
    from candidates c cross join lateral (select item.* from public.workflows item where item.id=c.id offset 0) w
    where case when p_workspace is null then true when p_workspace='personal' then w.org_id is null else w.org_id=p_workspace::uuid end
  ) select id,role from verdicts where role is not null;
$$;
revoke all on function public.workflow_list_access(text,text,text) from public,anon,authenticated;
grant execute on function public.workflow_list_access(text,text,text) to service_role;

create or replace function public.get_workflows_overview(
  p_user_id text,
  p_user_email text default null,
  p_type text default null
)
returns table (
  id uuid,
  user_id text,
  org_id uuid,
  access_scope text,
  organization_name text,
  title text,
  type text,
  prompt_md text,
  columns_config jsonb,
  language text,
  practice text,
  jurisdictions text[],
  is_system boolean,
  created_at timestamptz,
  allow_edit boolean,
  is_owner boolean,
  shared_by_name text
)
language sql
stable
set search_path=public,pg_temp
as $$
  with accessible as materialized (
    select w.*,access.role as list_role
    from public.workflow_list_access(p_user_id,p_user_email,null) access
    join public.workflows w on w.id=access.workflow_id
  ), owned as (
    select
      w.id,
      w.user_id::text as user_id,
      w.org_id,
      public.workflow_access_scope(w.id, w.org_id, w.visibility) as access_scope,
      (
        select nullif(trim(o.name), '')
        from public.organizations o
        where o.id = w.org_id
      ) as organization_name,
      w.title,
      w.type,
      w.prompt_md,
      w.columns_config,
      w.language,
      w.practice,
      w.jurisdictions,
      false as is_system,
      w.created_at,
      true as allow_edit,
      true as is_owner,
      null::text as shared_by_name,
      0 as sort_bucket
    from accessible w
    where w.user_id::text = p_user_id
      and w.list_role is not null
      and (p_type is null or w.type = p_type)
  ),
  shared as (
    select
      w.id,
      w.user_id::text as user_id,
      w.org_id,
      'shared'::text as access_scope,
      null::text as organization_name,
      w.title,
      w.type,
      w.prompt_md,
      w.columns_config,
      w.language,
      w.practice,
      w.jurisdictions,
      false as is_system,
      w.created_at,
      (ws.role in ('owner', 'editor')) as allow_edit,
      (ws.role = 'owner') as is_owner,
      nullif(trim(up.display_name), '') as shared_by_name,
      1 as sort_bucket
    from public.workflow_shares ws
    join accessible w
      on w.id = ws.workflow_id
    left join public.user_profiles up
      on up.user_id = ws.shared_by_user_id
    where lower(ws.shared_with_email) = lower(coalesce(p_user_email, ''))
      and w.org_id is null
      and (p_type is null or w.type = p_type)
  ),
  org_shared as (
    -- Workflows in an org the caller belongs to. Admins default to Owner and
    -- Members default to Editor; per-workflow overrides may narrow either.
    -- Mirrors resolveWorkflowAccess in routes/workflows.ts, so a row's
    -- affordances in the list match what the detail route will allow.
    select
      w.id,
      w.user_id::text as user_id,
      w.org_id,
      public.workflow_access_scope(w.id, w.org_id, w.visibility) as access_scope,
      (
        select nullif(trim(o.name), '')
        from public.organizations o
        where o.id = w.org_id
      ) as organization_name,
      w.title,
      w.type,
      w.prompt_md,
      w.columns_config,
      w.language,
      w.practice,
      w.jurisdictions,
      false as is_system,
      w.created_at,
      (w.list_role in ('owner', 'editor')) as allow_edit,
      (w.list_role = 'owner') as is_owner,
      nullif(trim(up.display_name), '') as shared_by_name,
      2 as sort_bucket
    from accessible w
    left join public.user_profiles up
      on up.user_id = w.user_id
    where w.org_id is not null
      and (w.user_id is null or w.user_id::text <> p_user_id)
      and (p_type is null or w.type = p_type)
      and w.list_role is not null
  ),
  visible_workflows as (
    select * from owned
    union all
    select * from shared
    union all
    select * from org_shared
  )
  select
    vw.id,
    vw.user_id,
    vw.org_id,
    vw.access_scope,
    vw.organization_name,
    vw.title,
    vw.type,
    vw.prompt_md,
    vw.columns_config,
    vw.language,
    vw.practice,
    vw.jurisdictions,
    vw.is_system,
    vw.created_at,
    vw.allow_edit,
    vw.is_owner,
    vw.shared_by_name
  from visible_workflows vw
  order by vw.sort_bucket asc, vw.created_at desc;
$$;

create or replace function public.get_workflows_overview(
  p_user_id text,
  p_user_email text,
  p_type text,
  p_scope text,
  p_limit integer,
  p_offset integer,
  p_search_term text,
  p_sort_key text,
  p_sort_direction text,
  p_practice text,
  p_language text,
  p_jurisdiction text,
  p_workspace text default null
)
returns table (
  id uuid,
  user_id text,
  org_id uuid,
  access_scope text,
  organization_name text,
  title text,
  type text,
  prompt_md text,
  columns_config jsonb,
  language text,
  practice text,
  jurisdictions text[],
  is_system boolean,
  created_at timestamptz,
  allow_edit boolean,
  is_owner boolean,
  shared_by_name text
)
language sql
stable
set search_path=public,pg_temp
as $$
  with accessible as materialized (
    select w.*,access.role as list_role
    from public.workflow_list_access(p_user_id,p_user_email,p_workspace) access
    join public.workflows w on w.id=access.workflow_id
  ), owned as (
    select
      w.id, w.user_id::text as user_id, w.org_id,
      public.workflow_access_scope(w.id, w.org_id, w.visibility) as access_scope,
      (
        select nullif(trim(o.name), '')
        from public.organizations o
        where o.id = w.org_id
      ) as organization_name,
      w.title, w.type, w.prompt_md,
      w.columns_config, w.language, w.practice, w.jurisdictions,
      false as is_system, w.created_at,
      true as allow_edit, true as is_owner, null::text as shared_by_name,
      0 as sort_bucket
    from accessible w
    where w.user_id::text = p_user_id
      and w.list_role is not null
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
  ),
  shared as (
    select
      w.id, w.user_id::text as user_id, w.org_id,
      'shared'::text as access_scope, null::text as organization_name,
      w.title, w.type, w.prompt_md,
      w.columns_config, w.language, w.practice, w.jurisdictions,
      false as is_system, w.created_at,
      (ws.role in ('owner', 'editor')) as allow_edit,
      (ws.role = 'owner') as is_owner,
      nullif(trim(up.display_name), '') as shared_by_name,
      1 as sort_bucket
    from public.workflow_shares ws
    join accessible w
      on w.id = ws.workflow_id
    left join public.user_profiles up
      on up.user_id = ws.shared_by_user_id
    where lower(ws.shared_with_email) = lower(coalesce(p_user_email, ''))
      and w.org_id is null
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
  ),
  org_shared as (
    -- Workflows in an org the caller belongs to. Admins default to Owner and
    -- Members default to Editor; per-workflow overrides may narrow either.
    -- Mirrors resolveWorkflowAccess in routes/workflows.ts and the legacy
    -- 3-argument overload. Under the scope filter these rows count as
    -- "shared" — shared-with-me and shared-via-my-org are one bucket from
    -- the caller's point of view.
    select
      w.id, w.user_id::text as user_id, w.org_id,
      public.workflow_access_scope(w.id, w.org_id, w.visibility) as access_scope,
      (
        select nullif(trim(o.name), '')
        from public.organizations o
        where o.id = w.org_id
      ) as organization_name,
      w.title, w.type, w.prompt_md,
      w.columns_config, w.language, w.practice, w.jurisdictions,
      false as is_system, w.created_at,
      (w.list_role in ('owner', 'editor')) as allow_edit,
      (w.list_role = 'owner') as is_owner,
      nullif(trim(up.display_name), '') as shared_by_name,
      2 as sort_bucket
    from accessible w
    left join public.user_profiles up
      on up.user_id = w.user_id
    where w.org_id is not null
      and (w.user_id is null or w.user_id::text <> p_user_id)
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
      and w.list_role is not null
  ),
  visible_workflows as (
    select * from owned
    union all
    select * from shared
    union all
    select * from org_shared
  )
  select
    vw.id, vw.user_id, vw.org_id, vw.access_scope, vw.organization_name,
    vw.title, vw.type, vw.prompt_md, vw.columns_config,
    vw.language, vw.practice, vw.jurisdictions, vw.is_system, vw.created_at,
    vw.allow_edit, vw.is_owner, vw.shared_by_name
  from visible_workflows vw
  where (
      coalesce(p_scope, 'all') = 'all'
      or (p_scope = 'owned' and vw.sort_bucket = 0)
      or (p_scope = 'shared' and vw.sort_bucket in (1, 2))
      or (p_scope = 'private' and vw.access_scope = 'private')
      or (
        p_scope = 'collaborative'
        and vw.access_scope in ('shared', 'organization')
      )
      or (p_scope = 'public' and vw.access_scope = 'organization')
      or (p_scope = 'nonpublic' and vw.access_scope <> 'organization')
    )
    and (
      p_search_term is null
      or p_search_term = ''
      or lower(vw.title) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
    )
    and (p_practice is null or vw.practice = p_practice)
    and (p_language is null or vw.language = p_language)
    and (p_jurisdiction is null or vw.jurisdictions @> array[p_jurisdiction])
  order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(vw.title, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(vw.title, '')) else null end desc,
    case when p_sort_key = 'type' and p_sort_direction = 'asc' then vw.type else null end asc,
    case when p_sort_key = 'type' and p_sort_direction = 'desc' then vw.type else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then vw.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then vw.created_at else null end desc,
    vw.sort_bucket asc,
    vw.created_at desc,
    vw.id asc
  limit greatest(coalesce(p_limit, 20), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.get_workflow_ids_overview(
  p_user_id text,
  p_user_email text,
  p_type text,
  p_scope text,
  p_search_term text,
  p_practice text,
  p_language text,
  p_jurisdiction text,
  p_limit integer,
  p_offset integer,
  p_workspace text default null
)
returns table (
  id uuid,
  user_id text
)
language sql
stable
set search_path=public,pg_temp
as $$
  with accessible as materialized (
    select w.*,access.role as list_role
    from public.workflow_list_access(p_user_id,p_user_email,p_workspace) access
    join public.workflows w on w.id=access.workflow_id
  ), owned as (
    select
      w.id, w.user_id::text as user_id,
      public.workflow_access_scope(w.id, w.org_id, w.visibility) as access_scope,
      w.title, w.practice, w.language, w.jurisdictions,
      w.created_at, 0 as sort_bucket
    from accessible w
    where w.user_id::text = p_user_id
      and w.list_role is not null
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
  ),
  shared as (
    select
      w.id, w.user_id::text as user_id, 'shared'::text as access_scope,
      w.title, w.practice, w.language, w.jurisdictions,
      w.created_at, 1 as sort_bucket
    from public.workflow_shares ws
    join accessible w
      on w.id = ws.workflow_id
    where lower(ws.shared_with_email) = lower(coalesce(p_user_email, ''))
      and w.org_id is null
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
  ),
  org_shared as (
    -- Same org-membership arm as get_workflows_overview: the ids RPC must
    -- compute the same visible set, or "select all matching" silently
    -- omits org-shared rows the list view shows.
    select
      w.id, w.user_id::text as user_id, public.workflow_access_scope(w.id, w.org_id, w.visibility) as access_scope,
      w.title, w.practice, w.language, w.jurisdictions,
      w.created_at, 2 as sort_bucket
    from accessible w
    where w.org_id is not null
      and (w.user_id is null or w.user_id::text <> p_user_id)
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
      and w.list_role is not null
  ),
  visible_workflows as (
    select * from owned
    union all
    select * from shared
    union all
    select * from org_shared
  )
  select vw.id, vw.user_id
  from visible_workflows vw
  where (
      coalesce(p_scope, 'all') = 'all'
      or (p_scope = 'owned' and vw.sort_bucket = 0)
      or (p_scope = 'shared' and vw.sort_bucket in (1, 2))
      or (p_scope = 'private' and vw.access_scope = 'private')
      or (
        p_scope = 'collaborative'
        and vw.access_scope in ('shared', 'organization')
      )
      or (p_scope = 'public' and vw.access_scope = 'organization')
      or (p_scope = 'nonpublic' and vw.access_scope <> 'organization')
    )
    and (
      p_search_term is null
      or p_search_term = ''
      or lower(vw.title) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
    )
    and (p_practice is null or vw.practice = p_practice)
    and (p_language is null or vw.language = p_language)
    and (p_jurisdiction is null or vw.jurisdictions @> array[p_jurisdiction])
  order by vw.sort_bucket asc, vw.created_at desc, vw.id asc
  limit greatest(coalesce(p_limit, 1000), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.get_workflow_filter_options(
  p_user_id text,
  p_user_email text default null,
  p_type text default null,
  p_scope text default 'all',
  p_workspace text default null
)
returns table (
  practices text[],
  languages text[],
  jurisdictions text[]
)
language sql
stable
set search_path=public,pg_temp
as $$
  with accessible as materialized (
    select w.*,access.role as list_role
    from public.workflow_list_access(p_user_id,p_user_email,p_workspace) access
    join public.workflows w on w.id=access.workflow_id
  ), owned as (
    select w.practice, w.language, w.jurisdictions, 'owned'::text as source
    from accessible w
    where w.user_id::text = p_user_id
      and w.list_role is not null
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
  ),
  shared as (
    select w.practice, w.language, w.jurisdictions, 'shared'::text as source
    from public.workflow_shares ws
    join accessible w on w.id = ws.workflow_id
    where lower(ws.shared_with_email) = lower(coalesce(p_user_email, ''))
      and w.org_id is null
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
  ),
  org_shared as (
    -- Same org-membership arm as get_workflows_overview, including the
    -- workflow_shares NOT EXISTS dedup, so a row visible via both routes
    -- contributes its options exactly once. Tagged 'shared' to match the
    -- overview's scope bucketing.
    select w.practice, w.language, w.jurisdictions, 'shared'::text as source
    from accessible w
    where w.org_id is not null
      and (w.user_id is null or w.user_id::text <> p_user_id)
      and (p_type is null or w.type = p_type)
      and public.workspace_matches(p_workspace, w.org_id)
      and w.list_role is not null
  ),
  visible as (
    select * from owned
    union all
    select * from shared
    union all
    select * from org_shared
  ),
  scoped as (
    select * from visible
    where coalesce(p_scope, 'all') = 'all' or source = p_scope
  )
  select
    coalesce(
      array_agg(distinct nullif(trim(practice), '') order by nullif(trim(practice), ''))
        filter (where nullif(trim(practice), '') is not null),
      array[]::text[]
    ) as practices,
    coalesce(
      array_agg(distinct nullif(trim(language), '') order by nullif(trim(language), ''))
        filter (where nullif(trim(language), '') is not null),
      array[]::text[]
    ) as languages,
    coalesce(
      (select array_agg(distinct jurisdiction order by jurisdiction)
       from scoped s
       cross join lateral unnest(coalesce(s.jurisdictions, array[]::text[])) jurisdiction
       where nullif(trim(jurisdiction), '') is not null),
      array[]::text[]
    ) as jurisdictions
  from scoped;
$$;

-- Migration date: 2026-10-30
create or replace function public.search_library_documents(
  p_user_id text,
  p_library_kind text,
  p_limit integer,
  p_offset integer,
  p_search_term text default null,
  p_file_type text default null,
  p_sort_key text default 'updated',
  p_sort_direction text default 'desc',
  p_workspace text default null
)
returns table (
  id uuid,
  project_id uuid,
  user_id text,
  status text,
  folder_id uuid,
  library_kind text,
  library_folder_id uuid,
  current_version_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  filename text,
  file_type text,
  storage_path text,
  pdf_storage_path text,
  size_bytes integer,
  page_count integer,
  textless_page_count integer,
  active_version_number integer
)
language sql
stable
set search_path=public,pg_temp
as $$
  select
    d.id,
    d.project_id,
    d.user_id::text as user_id,
    d.status,
    d.folder_id,
    d.library_kind,
    d.library_folder_id,
    d.current_version_id,
    d.created_at,
    d.updated_at,
    coalesce(nullif(trim(v.filename), ''), 'Untitled document') as filename,
    v.file_type,
    v.storage_path,
    v.pdf_storage_path,
    v.size_bytes,
    v.page_count,
    v.textless_page_count,
    v.version_number as active_version_number
  from public.documents d
  left join public.document_versions v
    on v.id = d.current_version_id
   and v.deleted_at is null
  where d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
    and (case when p_workspace is null then true when p_workspace='personal' then d.org_id is null else d.org_id=p_workspace::uuid end)
    and d.project_id is null
    and (
      (p_library_kind = 'file' and coalesce(d.library_kind, 'file') = 'file')
      or d.library_kind = p_library_kind
    )
    and (
      p_search_term is null
      or p_search_term = ''
      or lower(coalesce(v.filename, '')) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
    )
    and (
      p_file_type is null
      or lower(coalesce(v.file_type, '')) = lower(p_file_type)
    )
  order by
    case when p_sort_key = 'name' and p_sort_direction = 'asc' then lower(coalesce(v.filename, '')) else null end asc,
    case when p_sort_key = 'name' and p_sort_direction = 'desc' then lower(coalesce(v.filename, '')) else null end desc,
    case when p_sort_key = 'type' and p_sort_direction = 'asc' then lower(coalesce(v.file_type, '')) else null end asc,
    case when p_sort_key = 'type' and p_sort_direction = 'desc' then lower(coalesce(v.file_type, '')) else null end desc,
    case when p_sort_key = 'size' and p_sort_direction = 'asc' then coalesce(v.size_bytes, 0) else null end asc,
    case when p_sort_key = 'size' and p_sort_direction = 'desc' then coalesce(v.size_bytes, 0) else null end desc,
    case when p_sort_key = 'version' and p_sort_direction = 'asc' then coalesce(v.version_number, 0) else null end asc,
    case when p_sort_key = 'version' and p_sort_direction = 'desc' then coalesce(v.version_number, 0) else null end desc,
    case when p_sort_key = 'created' and p_sort_direction = 'asc' then d.created_at else null end asc,
    case when p_sort_key = 'created' and p_sort_direction = 'desc' then d.created_at else null end desc,
    case when p_sort_key = 'updated' and p_sort_direction = 'asc' then d.updated_at else null end asc,
    case when p_sort_key = 'updated' and p_sort_direction = 'desc' then d.updated_at else null end desc,
    d.updated_at desc,
    d.id asc
  limit greatest(coalesce(p_limit, 50), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.get_library_document_ids(
  p_user_id text,
  p_library_kind text,
  p_search_term text,
  p_file_type text,
  p_limit integer,
  p_offset integer,
  p_workspace text default null
)
returns table (
  id uuid,
  user_id text
)
language sql
stable
set search_path=public,pg_temp
as $$
  select d.id, d.user_id::text as user_id
  from public.documents d
  left join public.document_versions v
    on v.id = d.current_version_id
   and v.deleted_at is null
  where d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
    and (case when p_workspace is null then true when p_workspace='personal' then d.org_id is null else d.org_id=p_workspace::uuid end)
    and d.project_id is null
    and (
      (p_library_kind = 'file' and coalesce(d.library_kind, 'file') = 'file')
      or d.library_kind = p_library_kind
    )
    and (
      p_search_term is null
      or p_search_term = ''
      or lower(coalesce(v.filename, '')) like
        '%' || replace(replace(replace(lower(p_search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%'
        escape '\'
    )
    and (
      p_file_type is null
      or lower(coalesce(v.file_type, '')) = lower(p_file_type)
    )
  order by d.updated_at desc, d.id asc
  limit greatest(coalesce(p_limit, 1000), 1)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.get_library_filter_options(
  p_user_id text,
  p_library_kind text,
  p_workspace text default null
)
returns table (file_types text[])
language sql
stable
set search_path=public,pg_temp
as $$
  select coalesce(
    array_agg(distinct lower(v.file_type) order by lower(v.file_type))
      filter (where nullif(trim(v.file_type), '') is not null),
    array[]::text[]
  ) as file_types
  from public.documents d
  left join public.document_versions v
    on v.id = d.current_version_id
   and v.deleted_at is null
  where d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
    and (case when p_workspace is null then true when p_workspace='personal' then d.org_id is null else d.org_id=p_workspace::uuid end)
    and d.project_id is null
    and (
      (p_library_kind = 'file' and coalesce(d.library_kind, 'file') = 'file')
      or d.library_kind = p_library_kind
    );
$$;

-- Migration date: 2026-10-30
create or replace function public.find_document_text(
  p_user_id text,p_user_email text,p_workspace text,p_scope text,p_query text,
  p_project_id uuid default null,p_document_id uuid default null,p_version_id uuid default null,
  p_limit integer default 10,p_offset integer default 0
) returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb; project_allowed boolean; page_limit integer:=least(greatest(coalesce(p_limit,10),1),20);
begin
  if p_scope is null or p_scope not in ('project','library','templates','document') or p_query is null
    or char_length(trim(p_query))<2 or char_length(p_query)>500
    or p_offset is null or p_offset<0 or p_offset>100000
    or (p_scope='project' and p_project_id is null)
    or (p_scope='document' and p_document_id is null)
    or (p_version_id is not null and p_scope<>'document') then
    raise exception 'Invalid document search' using errcode='22023';
  end if;
  if p_scope='project' then
    select public.project_access_role(p.id,p.user_id,p.org_id,p_user_id,p_user_email) is not null
      into project_allowed from public.projects p where p.id=p_project_id;
  end if;
  with eligible as materialized (
    select d.id document_id,d.library_kind,v.id version_id,v.version_number,v.filename,v.file_type,
      v.storage_path,v.text_revision
    from public.documents d join public.document_versions v on v.document_id=d.id
    where d.archived_at is null and v.deleted_at is null
      and (case when p_version_id is null then v.id=d.current_version_id else v.id=p_version_id end)
      and (case when coalesce(p_workspace,'personal')='personal' then d.org_id is null else d.org_id=p_workspace::uuid end)
      and case p_scope
        when 'project' then d.project_id=p_project_id
        when 'library' then d.project_id is null and d.workflow_id is null and d.library_kind='file' and d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        when 'templates' then d.project_id is null and d.workflow_id is null and d.library_kind='template' and d.user_id=(case when p_user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_user_id::uuid end)
        when 'document' then d.id=p_document_id
        else false end
      and case when p_scope='project' then coalesce(project_allowed,false) and public.org_is_active(d.org_id)
        else public.document_text_access(d.id,p_user_id,p_user_email) end
  ), coverage as (
    select count(*) total_versions,
      count(*) filter(where t.status='ready') indexed_versions,
      count(*) filter(where t.status='failed') failed_versions,
      count(*) filter(where t.status is null or t.status in ('pending','processing')) pending_versions,
      count(*) filter(where t.status='ready' and t.textless_page_count>0) versions_needing_ocr
    -- Each eligible version's text is one primary-key probe (OFFSET 0 keeps
    -- the subquery from being flattened). Joined freely, a reused generic
    -- plan scanned the text table, or its trigram index, across all tenants.
    from eligible e left join lateral (
      select item.status,item.textless_page_count from public.document_version_texts item
      where item.version_id=e.version_id and item.source_revision=e.text_revision and item.extractor_version=1
      offset 0
    ) t on true
  ), hits as (
    select e.*,t.text_content,strpos(lower(t.text_content),lower(p_query)) pos
    from eligible e cross join lateral (
      select item.text_content from public.document_version_texts item
      where item.version_id=e.version_id and item.source_revision=e.text_revision
        and item.status='ready' and item.extractor_version=1 and lower(item.text_content) like
          '%'||replace(replace(replace(lower(p_query),'\','\\'),'%','\%'),'_','\_')||'%' escape '\'
      offset 0
    ) t
    order by e.document_id,e.version_id limit page_limit+1 offset p_offset
  ), page as (
    select * from hits order by document_id,version_id limit page_limit
  )
  select jsonb_build_object('coverage',(select to_jsonb(coverage) from coverage),
    'next_offset',case when (select count(*) from hits)>page_limit then p_offset+page_limit else null end,
    'matches',coalesce((select jsonb_agg(jsonb_build_object(
      'document_id',document_id,'version_id',version_id,'version_number',version_number,
      'revision',text_revision,'filename',filename,'file_type',file_type,'storage_path',storage_path,
      'library_kind',library_kind,'start_char',pos-1,'end_char',pos-1+char_length(p_query),
      'excerpt_start_char',greatest(pos-161,0),
      'excerpt',substring(text_content from greatest(pos-160,1) for char_length(p_query)+320)
    ) order by document_id,version_id) from page),'[]'::jsonb)) into result;
  return result;
end;
$$;

-- Migration date: 2026-10-30
-- Audit history may contain many events for the same resource. Resolve live
-- permissions per distinct resource and join the verdict back to each event.
-- Search still operates on redacted titles: hidden titles cannot affect counts.
create or replace function public.organization_audit_events(p_org_id uuid,p_actor_id uuid,p_actor_email text,p_event_ids uuid[])
returns setof public.audit_events language sql stable set search_path=public,pg_temp as $$
  with events as materialized (
    -- Two arms instead of "p_event_ids is null or a.id = any(p_event_ids)":
    -- this body is planned without parameter values, and an OR across a
    -- parameter test can use neither index. Each arm's parameter test is a
    -- one-time filter, so exactly one arm runs: a page's ids become
    -- primary-key lookups, and only the null form reads the organization.
    select a.* from public.audit_events a where p_event_ids is not null
      and a.id=any(p_event_ids) and a.org_id=p_org_id and exists(
        select 1 from public.active_org_members m where m.org_id=p_org_id and m.user_id=p_actor_id and m.role in ('owner','admin'))
    union all
    select a.* from public.audit_events a where p_event_ids is null and a.org_id=p_org_id and exists(
        select 1 from public.active_org_members m where m.org_id=p_org_id and m.user_id=p_actor_id and m.role in ('owner','admin'))
  ), actor as materialized (
    select public.can_access_org_private_content(p_org_id,p_actor_id) opens_private
  ), documents as materialized (
    select d.* from (select distinct document_id from events where document_id is not null) ids
    join public.documents d on d.id=ids.document_id and d.org_id=p_org_id and d.archived_at is null
  ), chats as materialized (
    select c.*,public.chat_access_role(c.id,c.user_id,c.project_id,c.org_id,p_actor_id::text,p_actor_email) role
    from (select distinct chat_id from events where chat_id is not null) ids
    join public.chats c on c.id=ids.chat_id and c.org_id=p_org_id and c.archived_at is null
  ), reviews as materialized (
    select r.*,public.review_access_role(r.id,r.user_id,r.project_id,r.org_id,p_actor_id::text,p_actor_email) role
    from (select distinct review_id from events where review_id is not null) ids
    join public.tabular_reviews r on r.id=ids.review_id and r.org_id=p_org_id and r.archived_at is null
  ), projects as materialized (
    select p.id,public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email) role
    from (select project_id from events where project_id is not null union select project_id from documents where project_id is not null) ids
    join public.projects p on p.id=ids.project_id and p.org_id=p_org_id
  ), workflows as materialized (
    select w.id,public.workflow_access_role(w.id,w.user_id,w.org_id,p_actor_id::text,p_actor_email) role
    from (select distinct workflow_id from documents where workflow_id is not null) ids
    join public.workflows w on w.id=ids.workflow_id and w.org_id=p_org_id
  ), document_verdicts as materialized (
    select d.id,(p.role is not null or w.role is not null
      or (d.project_id is null and d.workflow_id is null and d.user_id=p_actor_id)
      or public.org_private_document_access(d.org_id,d.id,p_actor_id::text)) can_view
    from documents d left join projects p on p.id=d.project_id left join workflows w on w.id=d.workflow_id
  ), targets as materialized (
    select a.id,
      case when a.document_id is not null then case when d.project_id is not null then 'project' when d.workflow_id is not null then 'workflow' else 'document' end
        when a.review_id is not null then case when r.project_id is not null then 'project' else 'tabular_review' end
        when a.chat_id is not null then case when c.project_id is not null then 'project' else 'chat' end
        when a.project_id is not null then 'project'
        when a.action in ('org.private_content.opened','org.private_content.closed') then a.detail->>'kind'
        when a.detail->>'workflow_id' is not null then 'workflow' end kind,
      case when a.document_id is not null then coalesce(d.project_id,d.workflow_id,d.id)::text
        when a.review_id is not null then coalesce(r.project_id,r.id)::text
        when a.chat_id is not null then coalesce(c.project_id,c.id)::text
        when a.project_id is not null then p.id::text
        when a.action in ('org.private_content.opened','org.private_content.closed') then a.detail->>'item_id'
        else a.detail->>'workflow_id' end item_id
    from events a left join documents d on d.id=a.document_id left join reviews r on r.id=a.review_id
      left join chats c on c.id=a.chat_id left join projects p on p.id=a.project_id
  ), private_descriptors as materialized (
    select target.kind,target.item_id,jsonb_build_object('kind',item.kind,'item_id',item.item_id,
      'has_access',public.org_private_access_role(p_org_id,item.kind,item.item_id,p_actor_id::text) is not null) access
    from (select distinct kind,item_id from targets where item_id is not null) target
    cross join lateral public.org_private_content_item(p_org_id,target.kind,
      case when target.item_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then target.item_id::uuid end) item
    where (select opens_private from actor) and item.user_id is distinct from p_actor_id
  ), scoped as (
    select a.*,pd.access as private_access,(
      pd.access is not null
      or (a.action like 'org.%' and (a.action not in ('org.private_content.opened','org.private_content.closed') or (select opens_private from actor)))
      or a.user_id=p_actor_id or p.role is not null or c.role is not null or r.role is not null or d.can_view
    ) can_view
    from events a left join targets t on t.id=a.id left join private_descriptors pd on pd.kind=t.kind and pd.item_id=t.item_id
      left join projects p on p.id=a.project_id left join chats c on c.id=a.chat_id
      left join reviews r on r.id=a.review_id left join document_verdicts d on d.id=a.document_id
  )
  select (jsonb_populate_record(null::public.audit_events,(to_jsonb(s)-'can_view'-'private_access')||
    case when s.can_view then jsonb_build_object('detail',
      case when s.private_access is null then s.detail-'private_content_access'
        else (coalesce(s.detail,'{}'::jsonb)-'private_content_access')||jsonb_build_object('private_content_access',s.private_access) end)
    else jsonb_build_object('title',null,'detail',null,'project_id',null,'chat_id',null,'review_id',null,'document_id',null) end
  )).* from scoped s;
$$;

-- Migration date: 2026-10-30
create or replace function public.cleanup_removed_org_member_overrides()
returns trigger language plpgsql set search_path = public as $$
declare item record; successor uuid; actor uuid; item_table text; item_title text;
declare snapshot jsonb; active boolean; former_user uuid; needs_reference_fence boolean;
begin
  select deleted_at is null into active from public.organizations where id=old.org_id for update;
  if not found then return old; end if;
  if public.org_is_team(old.org_id) then
    -- The auth row is already gone during an account-deletion cascade.
    select id into former_user from auth.users where id=old.user_id;
    if active then
      successor:=coalesce(nullif(current_setting('northwrit.departure_successor',true),'')::uuid,
      public.org_default_departure_successor(old.org_id,array[old.user_id]));
      actor:=coalesce(nullif(current_setting('northwrit.departure_actor',true),'')::uuid,successor);
    end if;
    -- Keep the organization serialization fence (also used by membership
    -- and account deletion). Projects/workflows need only affected-root locks.
    -- Grant mutations lock their parent, and grants to the departing member
    -- also lock that membership. Keep the original table/id lock order.
    -- JSON document references do not acquire a document FK lock. A retained
    -- chat/review can therefore hold an uncommitted reference to departing
    -- documents. Only standalone documents (project_id and workflow_id null,
    -- archived or not, so an in-flight restore is covered) can be departure
    -- items, so only they need the broad fence over every chat and review.
    -- Project/workflow documents follow their root. A document that becomes
    -- standalone while this runs is caught by the re-check after its row lock
    -- below. New document inserts acquire the organization fence, so cannot
    -- appear behind either check.
    select exists(select 1 from public.documents
      where org_id=old.org_id and user_id=old.user_id and project_id is null and workflow_id is null)
      into needs_reference_fence;
    perform root.id from public.projects root join (
      select id from public.projects where org_id=old.org_id and user_id=old.user_id
      union select project_id from public.project_org_access_overrides where org_id=old.org_id and user_id=old.user_id and role='owner'
    ) affected on affected.id=root.id
    where root.org_id=old.org_id order by root.id for update of root;
    perform root.id from public.workflows root join (
      select id from public.workflows where org_id=old.org_id and user_id=old.user_id
      union select workflow_id from public.workflow_org_access_overrides where org_id=old.org_id and user_id=old.user_id and role='owner'
    ) affected on affected.id=root.id
    where root.org_id=old.org_id order by root.id for update of root;
    if needs_reference_fence then
      perform id from public.chats where org_id=old.org_id order by id for update;
      perform id from public.tabular_reviews where org_id=old.org_id order by id for update;
    else
      perform root.id from public.chats root join (
        select id from public.chats where org_id=old.org_id and user_id=old.user_id
        union select g.chat_id from public.chat_access_grants g join public.user_profiles p on lower(p.email)=g.email
          where p.user_id=old.user_id and g.role='owner'
      ) affected on affected.id=root.id
      where root.org_id=old.org_id order by root.id for update of root;
      perform root.id from public.tabular_reviews root join (
        select id from public.tabular_reviews where org_id=old.org_id and user_id=old.user_id
        union select g.tabular_review_id from public.tabular_review_access_grants g join public.user_profiles p on lower(p.email)=g.email
          where p.user_id=old.user_id and g.role='owner'
      ) affected on affected.id=root.id
      where root.org_id=old.org_id order by root.id for update of root;
    end if;
    perform id from public.documents where org_id=old.org_id and user_id=old.user_id order by id for update;
    -- A move out of a project/workflow updates the document row, so any such
    -- move that was in flight at the first check has now committed (or rolled
    -- back) and no new one can start. If it made a document standalone, take
    -- the broad fence now: this rare path locks chats/reviews after documents.
    if not needs_reference_fence and exists(select 1 from public.documents
      where org_id=old.org_id and user_id=old.user_id and project_id is null and workflow_id is null) then
      perform id from public.chats where org_id=old.org_id order by id for update;
      perform id from public.tabular_reviews where org_id=old.org_id order by id for update;
    end if;
    -- Deleted organizations cannot transfer work. Archive every departure
    -- item so restoring the organization never exposes ownerless private work.
    select coalesce(jsonb_agg(to_jsonb(i) ||
      case when active then '{}'::jsonb else '{"disposition":"archive"}'::jsonb end),'[]') into snapshot
      from public.org_members_departure_items(old.org_id,array[old.user_id]) i;
    for item in select * from jsonb_to_recordset(snapshot) as x(kind text,item_id uuid,title text,disposition text) loop
      if item.disposition='transfer' then
        if successor is null or successor=old.user_id then
          raise exception 'An organization must keep at least one owner' using errcode='23514';
        end if;
        perform public.assign_org_departure_item(old.org_id,item.kind,item.item_id,successor,actor);
      else
        item_table:=case item.kind when 'project' then 'projects' when 'workflow' then 'workflows'
          when 'chat' then 'chats' when 'tabular_review' then 'tabular_reviews' else 'documents' end;
        if item.kind='document' then
          select coalesce(v.filename,'Untitled document') into item_title from public.documents d
            left join public.document_versions v on v.id=d.current_version_id where d.id=item.item_id;
        else
          execute format('select coalesce(%I, ''Untitled'') from public.%I where id=$1',
            case when item.kind='project' then 'name' else 'title' end,item_table) into item_title using item.item_id;
        end if;
        insert into public.org_departure_archives(org_id,kind,item_id,former_user_id,title)
          values(old.org_id,item.kind,item.item_id,former_user,item_title) on conflict(kind,item_id) do nothing;
        -- Null creator prevents a re-invited member reclaiming archived work.
        execute format('update public.%I set archived_at=now(),user_id=null where id=$1',item_table) using item.item_id;
        if item.kind='chat' then delete from public.chat_access_grants where chat_id=item.item_id;
        elsif item.kind='tabular_review' then delete from public.tabular_review_access_grants where tabular_review_id=item.item_id;
        end if;
      end if;
      insert into public.org_departure_events(org_id,actor_id,action,detail) values(old.org_id,actor,
        case when item.disposition='transfer' then 'item.transferred' else 'item.archived' end,
        jsonb_build_object('kind',item.kind,'item_id',item.item_id,'assigned_to',case when item.disposition='transfer' then successor end));
    end loop;
    insert into public.org_departure_events(org_id,actor_id,action,detail)
      values(old.org_id,actor,'member.departed',jsonb_build_object('transferred',
        (select count(*) from jsonb_array_elements(snapshot) x where x->>'disposition'='transfer'),
        'archived',(select count(*) from jsonb_array_elements(snapshot) x where x->>'disposition'='archive')));
  end if;
  if public.org_is_team(old.org_id) then
    update public.projects set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.workflows set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.chats set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.tabular_reviews set user_id=null where org_id=old.org_id and user_id=old.user_id;
    update public.documents set user_id=null where org_id=old.org_id and user_id=old.user_id;
  end if;
  delete from public.project_org_access_overrides where org_id=old.org_id and user_id=old.user_id;
  delete from public.workflow_org_access_overrides where org_id=old.org_id and user_id=old.user_id;
  delete from public.chat_access_grants g using public.chats c,public.user_profiles p
    where g.chat_id=c.id and c.org_id=old.org_id and p.user_id=old.user_id and g.email=lower(p.email);
  delete from public.tabular_review_access_grants g using public.tabular_reviews r,public.user_profiles p
    where g.tabular_review_id=r.id and r.org_id=old.org_id and p.user_id=old.user_id and g.email=lower(p.email);
  return old;
end;
$$;

-- Migration date: 2026-10-30
-- Select the project page before hydrating filename matches. A match test
-- needs only existence; it must not transfer every matching document from
-- every reachable project merely to discard all but one page in JavaScript.
create or replace function public.search_project_directory(
  p_user_id text,p_user_email text,p_search_term text,p_limit integer,p_offset integer,p_workspace text default null
) returns jsonb language sql stable set search_path=public,pg_temp as $$
  with search as materialized (
    select lower(coalesce(p_search_term,'')) term,
      '%'||replace(replace(replace(coalesce(p_search_term,''),'\','\\'),'%','\%'),'_','\_')||'%' pattern
  ), reachable as materialized (
    select p.* from public.project_list_access(p_user_id,p_user_email,p_workspace) access
    join public.projects p on p.id=access.project_id
  ), page as materialized (
    select p.* from reachable p cross join search s
    where strpos(lower(coalesce(p.name,'')),s.term)>0 or strpos(lower(coalesce(p.cm_number,'')),s.term)>0
      or exists(select 1 from public.documents d join public.document_versions v on v.id=d.current_version_id and v.deleted_at is null
        where d.project_id=p.id and v.filename ilike s.pattern escape '\')
    order by p.updated_at desc nulls last,p.id
    limit greatest(coalesce(p_limit,20),1)+1 offset greatest(coalesce(p_offset,0),0)
  ), page_documents as materialized (
    select d.* from page p cross join search s
    cross join lateral (
      select item.* from public.documents item
      join public.document_versions v on v.id=item.current_version_id and v.deleted_at is null
      where item.project_id=p.id and v.filename ilike s.pattern escape '\'
      offset 0
    ) d
  ), grouped_documents as (
    select d.project_id,jsonb_agg(to_jsonb(d) order by d.id) documents from page_documents d group by d.project_id
  )
  select coalesce(jsonb_agg(to_jsonb(p)||jsonb_build_object(
    'is_owner',coalesce(p.user_id::text=p_user_id,false),'documents',coalesce(d.documents,'[]'::jsonb),'folders','[]'::jsonb
  ) order by p.updated_at desc nulls last,p.id),'[]'::jsonb)
  from page p left join grouped_documents d on d.project_id=p.id;
$$;
revoke all on function public.search_project_directory(text,text,text,integer,integer,text) from public,anon,authenticated;
grant execute on function public.search_project_directory(text,text,text,integer,integer,text) to service_role;

-- Compatibility overload delegates to the final workspace-aware review RPC.
create or replace function public.get_tabular_reviews_overview(
  p_user_id text,
  p_user_email text default null,
  p_project_id text default null
)
returns table (
  id uuid,
  project_id uuid,
  user_id text,
  title text,
  columns_config jsonb,
  document_ids jsonb,
  workflow_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  is_owner boolean,
  access_role text,
  document_count integer
)
language sql
stable
as $$
  select *
  from public.get_tabular_reviews_overview(
    p_user_id, p_user_email, p_project_id, 'all', 2147483647, 0,
    null, 'created', 'desc'
  );
$$;

-- Migration date: 2026-11-01
-- Every ON DELETE CASCADE / SET NULL runs "where <child column> = <deleted
-- parent id>" once per deleted parent row. Without an index led by that
-- column each one scans the whole child table across every tenant. Nullable
-- columns are indexed only where set: the cascade's equality implies it.
create index if not exists tabular_cells_row_idx
  on public.tabular_cells(row_id);
create index if not exists tabular_cells_document_idx
  on public.tabular_cells(document_id);
create index if not exists tabular_review_rows_document_idx
  on public.tabular_review_rows(document_id) where document_id is not null;
create index if not exists tabular_review_rows_folder_idx
  on public.tabular_review_rows(folder_id) where folder_id is not null;
create index if not exists tabular_review_rows_library_folder_idx
  on public.tabular_review_rows(library_folder_id) where library_folder_id is not null;
create index if not exists documents_current_version_idx
  on public.documents(current_version_id) where current_version_id is not null;
create index if not exists documents_folder_idx
  on public.documents(folder_id) where folder_id is not null;
create index if not exists documents_library_folder_idx
  on public.documents(library_folder_id) where library_folder_id is not null;
create index if not exists playbook_runs_edited_version_idx
  on public.playbook_runs(edited_version_id) where edited_version_id is not null;
create index if not exists tabular_reviews_workflow_idx
  on public.tabular_reviews(workflow_id) where workflow_id is not null;
create index if not exists project_subfolders_parent_idx
  on public.project_subfolders(parent_folder_id) where parent_folder_id is not null;
-- clear_org_private_item_access deletes "where kind=<item kind> and
-- item_id=<deleted item>" on every delete/move/archive of a project,
-- workflow, chat, review or document. Neither existing index leads with it.
create index if not exists org_private_content_access_item_idx
  on public.org_private_content_access(kind,item_id);

-- Migration date: 2026-11-01
-- Membership candidates: an organization's public projects/workflows are
-- reachable by every member without touching its private ones.
create index if not exists projects_org_visibility_idx
  on public.projects(org_id,visibility) where org_id is not null;
create index if not exists workflows_org_visibility_idx
  on public.workflows(org_id,visibility) where org_id is not null;

-- Migration date: 2026-11-01
-- Reverse document references: which chat messages and reviews name one
-- document. jsonb_path_ops serves files @> '[{"document_id":"..."}]';
-- document_ids needs the default opclass for its ? (key/element) test, and
-- no partial predicate: the planner cannot prove "document_ids is not null"
-- from a ? test against a parameter, so a partial index would go unused.
create index if not exists chat_messages_files_idx
  on public.chat_messages using gin (files jsonb_path_ops) where files is not null;
create index if not exists tabular_reviews_document_ids_idx
  on public.tabular_reviews using gin (document_ids);

-- Migration date: 2026-11-01
-- Payload lookups the backend runs against db_jobs. Without these each one
-- reads the whole queue table, done and failed history included:
--  * account erasure deletes every job naming the user (payload userId, or
--    base.userId) and lists that user's export.build jobs;
--  * account erasure lists the user's memory.consolidate jobs by actorUserId
--    in any status (the epoch index covers only live ones);
--  * document_cache_writer_active and the inline text runner find a
--    version's precompute/extract jobs by versionId.
-- Partial predicates keep each index to the rows that carry the key; an
-- equality on the expression implies "is not null", so the planner can use
-- them for parameterized queries.
create index if not exists db_jobs_payload_user_idx
  on public.db_jobs((payload->>'userId')) where (payload->>'userId') is not null;
create index if not exists db_jobs_payload_base_user_idx
  on public.db_jobs((payload->'base'->>'userId')) where (payload->'base'->>'userId') is not null;
create index if not exists db_jobs_memory_actor_idx
  on public.db_jobs((payload->>'actorUserId')) where kind = 'memory.consolidate';
create index if not exists db_jobs_text_version_idx
  on public.db_jobs((payload->>'versionId'))
  where kind in ('document.extract_text', 'document.precompute_text');

-- Migration date: 2026-11-01
-- resolve_project_folder_path / resolve_library_folder_path look a sibling
-- up by its case- and space-insensitive name once per path segment, and
-- once per "(2)", "(3)" ... rename probe. With only (project_id) or
-- (user_id, library_kind) indexed, each lookup read every folder in the
-- project or library. Keyed by the normalized name, a lookup reads only
-- the folders of that name; the parent (matched with IS NOT DISTINCT FROM,
-- which no index can serve) and workspace are checked on those few rows.
create index if not exists project_subfolders_name_idx
  on public.project_subfolders(project_id,lower(btrim(name)));
create index if not exists library_folders_name_idx
  on public.library_folders(user_id,library_kind,lower(btrim(name)));

-- Migration date: 2026-11-01
-- list_org_private_content pages an organization's private catalogue by
-- lower(title), item id. Each kind's catalogue rows, in that order, so a
-- page reads about offset + limit rows per kind instead of sorting them all.
create index if not exists projects_private_catalogue_idx
  on public.projects(org_id,lower(name),id) where archived_at is null and visibility = 'private';
create index if not exists workflows_private_catalogue_idx
  on public.workflows(org_id,lower(title),id) where archived_at is null and visibility = 'private';
create index if not exists chats_private_catalogue_idx
  on public.chats(org_id,lower(title),id) where archived_at is null and project_id is null;
create index if not exists tabular_reviews_private_catalogue_idx
  on public.tabular_reviews(org_id,lower(title),id) where archived_at is null and project_id is null;

-- Migration date: 2026-11-01
-- backfill_document_text's work list: text rows not yet ready. Ready rows
-- (almost all of them) stay out of the index.
create index if not exists document_version_texts_unfinished_idx
  on public.document_version_texts(status,version_id) where status <> 'ready';

-- Migration date: 2026-11-17
-- Draft text is separate from source document files; all revisions are unapproved.
create table if not exists public.work_products (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  current_version_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists work_products_project_updated on public.work_products(project_id,updated_at desc,id);
create table if not exists public.work_product_versions (
  id uuid primary key,
  work_product_id uuid not null references public.work_products(id) on delete cascade,
  revision integer not null check (revision > 0),
  based_on_version_id uuid,
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 100000),
  scope text not null check (char_length(scope) <= 10000),
  assumptions text not null check (char_length(assumptions) <= 10000),
  sources jsonb not null check (jsonb_typeof(sources)='array' and jsonb_array_length(sources)<=50),
  created_by uuid references auth.users(id) on delete set null,
  author_label text not null,
  created_at timestamptz not null default now(),
  unique(work_product_id,revision),
  unique(work_product_id,id)
);
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.work_products'::regclass and conname='work_products_current_version_fkey') then
    alter table public.work_products add constraint work_products_current_version_fkey
      foreign key(id,current_version_id) references public.work_product_versions(work_product_id,id) deferrable initially deferred;
  end if;
end; $$;
alter table public.work_products enable row level security;
alter table public.work_product_versions enable row level security;
revoke all on public.work_products,public.work_product_versions from public,anon,authenticated,service_role;
grant select on public.work_products,public.work_product_versions to service_role;

create or replace function public.resolve_work_product_sources(p_project_id uuid,p_actor_id uuid,p_actor_email text,p_sources jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  p public.projects%rowtype;
  item jsonb;
  source record;
  result jsonb := '[]'::jsonb;
begin
  select * into p from public.projects where id=p_project_id;
  if not found or public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email) is null then
    raise exception 'work_product_matter_denied' using errcode='P0002';
  end if;
  if jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources)>50 then
    raise exception 'work_product_invalid_sources' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(p_sources) loop
    select v.filename,v.version_number,v.content_sha256 into source
    from public.document_versions v join public.documents d on d.id=v.document_id
    where d.id=(item->>'document_id')::uuid and v.id=(item->>'version_id')::uuid
      and d.project_id=p_project_id and d.archived_at is null and v.deleted_at is null
      and v.storage_path is not null and v.content_sha256=item->>'content_sha256'
      and v.content_sha256 ~ '^[a-f0-9]{64}$'
      and public.document_text_access(d.id,p_actor_id::text,p_actor_email)
    for share of d,v;
    if not found then raise exception 'work_product_evidence_stale' using errcode='P0001'; end if;
    result := result || jsonb_build_array(jsonb_build_object(
      'document_id',item->>'document_id','version_id',item->>'version_id',
      'content_sha256',source.content_sha256,'filename',coalesce(source.filename,'Source document'),
      'version_number',source.version_number,'locator',coalesce(item->>'locator','')));
  end loop;
  return result;
end; $$;

create or replace function public.save_work_product_version(
  p_project_id uuid,p_work_product_id uuid,p_actor_id uuid,p_actor_email text,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  project public.projects%rowtype;
  product public.work_products%rowtype;
  version public.work_product_versions%rowtype;
  sources jsonb;
  request_id uuid := (p_payload->>'request_id')::uuid;
  expected uuid := (p_payload->>'expected_version_id')::uuid;
  next_revision integer;
  author text;
begin
  select * into project from public.projects where id=p_project_id for share;
  if not found or public.project_access_role(project.id,project.user_id,project.org_id,p_actor_id::text,p_actor_email) is null then
    raise exception 'work_product_matter_denied' using errcode='P0002';
  end if;
  if public.project_access_role(project.id,project.user_id,project.org_id,p_actor_id::text,p_actor_email) not in ('owner','editor') then
    raise exception 'work_product_edit_denied' using errcode='42501';
  end if;
  if request_id is null then raise exception 'work_product_invalid_request' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(request_id::text,17));
  sources := public.resolve_work_product_sources(p_project_id,p_actor_id,p_actor_email,p_payload->'sources');
  select * into version from public.work_product_versions where id=request_id;
  if found then
    select * into product from public.work_products where id=version.work_product_id for update;
    if product.project_id<>p_project_id or (p_work_product_id is not null and product.id<>p_work_product_id) then
      raise exception 'work_product_not_found' using errcode='P0002';
    end if;
    if version.based_on_version_id is distinct from expected or version.title is distinct from p_payload->>'title' or version.body is distinct from p_payload->>'body'
      or version.scope is distinct from p_payload->>'scope' or version.assumptions is distinct from p_payload->>'assumptions'
      or version.sources is distinct from sources or version.created_by is distinct from p_actor_id then
      raise exception 'work_product_request_conflict' using errcode='P0001';
    end if;
    return jsonb_build_object('work_product',to_jsonb(product),'version',to_jsonb(version),'idempotent',true);
  end if;
  if p_work_product_id is null then
    if expected is not null then raise exception 'work_product_version_conflict' using errcode='P0001'; end if;
    insert into public.work_products(project_id,title) values(p_project_id,p_payload->>'title') returning * into product;
    next_revision := 1;
  else
    select * into product from public.work_products where id=p_work_product_id and project_id=p_project_id for update;
    if not found then raise exception 'work_product_not_found' using errcode='P0002'; end if;
    if product.current_version_id is distinct from expected then raise exception 'work_product_version_conflict' using errcode='P0001'; end if;
    select coalesce(max(revision),0)+1 into next_revision from public.work_product_versions where work_product_id=product.id;
  end if;
  select coalesce(nullif(left(display_name,200),''),'NorthWrit member') into author from public.user_profiles where user_id=p_actor_id;
  insert into public.work_product_versions(id,work_product_id,revision,based_on_version_id,title,body,scope,assumptions,sources,created_by,author_label)
  values(request_id,product.id,next_revision,expected,p_payload->>'title',p_payload->>'body',p_payload->>'scope',p_payload->>'assumptions',sources,p_actor_id,coalesce(author,'NorthWrit member')) returning * into version;
  update public.work_products set current_version_id=version.id,title=version.title,updated_at=now() where id=product.id returning * into product;
  return jsonb_build_object('work_product',to_jsonb(product),'version',to_jsonb(version),'idempotent',false);
end; $$;
revoke all on function public.resolve_work_product_sources(uuid,uuid,text,jsonb),public.save_work_product_version(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.resolve_work_product_sources(uuid,uuid,text,jsonb),public.save_work_product_version(uuid,uuid,uuid,text,jsonb) to service_role;

-- Migration date: 2026-11-17
-- Recheck the queued session actor at each matter upload publication boundary.
-- Other upload scopes retain their existing authorization contract.
create index if not exists upload_session_files_resource_idx on public.upload_session_files(resource_id);

create or replace function public.assert_upload_matter_access(p_session_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare
  s public.upload_sessions%rowtype;
  p public.projects%rowtype;
  project_id uuid;
  actor_role text;
begin
  select * into s from public.upload_sessions where id=p_session_id;
  if not found then raise exception 'upload_access_revoked' using errcode='42501'; end if;
  if s.purpose='document_create' and s.destination->>'scope'='project' then
    project_id := (s.destination->>'project_id')::uuid;
  elsif s.purpose in ('document_version_create','document_version_replace') then
    select d.project_id into project_id from public.documents d where d.id=(s.destination->>'document_id')::uuid;
    if not found then raise exception 'upload_access_revoked' using errcode='42501'; end if;
  else return;
  end if;
  if project_id is null then return; end if;
  select * into p from public.projects where id=project_id;
  if not found then raise exception 'upload_access_revoked' using errcode='42501'; end if;
  actor_role := public.project_access_role(p.id,p.user_id,p.org_id,s.user_id::text,s.user_email);
  if actor_role is null or actor_role not in ('owner','editor') then
    raise exception 'upload_access_revoked' using errcode='42501';
  end if;
end; $$;

create or replace function public.guard_upload_matter_publication()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare session_id uuid; slug text;
begin
  if tg_table_name='upload_session_files' then
    if new.status='completed' and old.status is distinct from 'completed' then
      perform public.assert_upload_matter_access(new.session_id);
    end if;
  elsif tg_table_name='documents' then
    if tg_op='INSERT' or (new.status is distinct from old.status and new.status in ('processing','ready'))
      or (new.current_version_id is distinct from old.current_version_id and new.current_version_id is not null) then
      for session_id in select distinct f.session_id from public.upload_session_files f
        where f.status in ('uploaded','processing') and (f.resource_id=new.id or f.resource_id=new.current_version_id)
      loop perform public.assert_upload_matter_access(session_id); end loop;
    end if;
  else
    -- Replacement bytes have a stable per-file resource slug; match only that
    -- upload, so another actor's queued replacement cannot veto unrelated edits.
    slug := substring(new.storage_path from '/versions/([a-f0-9]{32})[.]');
    for session_id in select distinct f.session_id from public.upload_session_files f
      where f.status in ('uploaded','processing') and
        (f.id=new.id or f.resource_id=new.id or f.resource_id=slug::uuid)
    loop perform public.assert_upload_matter_access(session_id); end loop;
  end if;
  return new;
end; $$;

drop trigger if exists documents_upload_matter_guard on public.documents;
create trigger documents_upload_matter_guard before insert or update of status,current_version_id on public.documents
for each row execute function public.guard_upload_matter_publication();
drop trigger if exists versions_upload_matter_guard on public.document_versions;
create trigger versions_upload_matter_guard before insert or update of storage_path,pdf_storage_path,content_sha256 on public.document_versions
for each row execute function public.guard_upload_matter_publication();
drop trigger if exists result_upload_matter_guard on public.upload_session_files;
create trigger result_upload_matter_guard before update of status on public.upload_session_files
for each row execute function public.guard_upload_matter_publication();
revoke all on function public.assert_upload_matter_access(uuid),public.guard_upload_matter_publication() from public,anon,authenticated;
grant execute on function public.assert_upload_matter_access(uuid) to service_role;

-- Keep older builds compatible, but require the barriers for updated workers.
create or replace function public.document_lifecycle_version()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    -- 20260914_01: the five lifecycle RPCs. Without them every upload,
    -- version and edit fails and deletes orphan their objects.
    when (
      select count(distinct p.proname)
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in (
           'create_document_version',
           'create_document_versions',
           'activate_document_version',
           'delete_document_version',
           'queue_document_version_cleanup'
         )
    ) <> 5 then 0
    -- 20260916_01: the upload retry marker. Code that stamps it against a
    -- database without the column fails every new-document upload, so the
    -- guard has to count it as part of the contract.
    when not exists (
      select 1
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname = 'upload_session_files'
         and a.attname = 'document_created_at'
         and a.attnum > 0
         and not a.attisdropped
    ) then 1
    -- Version 3 requires all current upload publication barriers enabled.
    when (select count(*) from pg_catalog.pg_trigger t
      join pg_catalog.pg_class c on c.oid=t.tgrelid
      join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and t.tgenabled in ('O','A') and not t.tgisinternal
        and t.tgfoid='public.guard_upload_matter_publication()'::pg_catalog.regprocedure
        and (c.relname,t.tgname) in (
          ('documents','documents_upload_matter_guard'),
          ('document_versions','versions_upload_matter_guard'),
          ('upload_session_files','result_upload_matter_guard'))) <> 3 then 2
    else 3
  end;
$$;
revoke all on function public.document_lifecycle_version()
  from public, anon, authenticated;
grant execute on function public.document_lifecycle_version() to service_role;

-- Migration date: 2026-11-17
create table if not exists public.work_product_recoveries (
 id uuid primary key,
 project_id uuid not null references public.projects(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 work_product_id uuid references public.work_products(id) on delete cascade,
 base_version_id uuid references public.work_product_versions(id) on delete cascade,
 sequence integer not null default 0 check(sequence>=0),
 fields jsonb,
 discarded_at timestamptz,
 updated_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '24 hours'
);
alter table public.work_product_recoveries enable row level security;
revoke all on public.work_product_recoveries from public,anon,authenticated,service_role;
grant select on public.work_product_recoveries to service_role;
create index if not exists work_product_recovery_owner_idx on public.work_product_recoveries(user_id,project_id,updated_at desc);
create index if not exists work_product_recovery_expiry_idx on public.work_product_recoveries(expires_at);

create or replace function public.write_work_product_recovery(p_id uuid,p_project_id uuid,p_actor_id uuid,p_actor_email text,
 p_sequence integer,p_work_product_id uuid,p_base_version_id uuid,p_fields jsonb,p_discard boolean default false)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.projects%rowtype; r public.work_product_recoveries%rowtype; role_name text;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text||p_actor_id::text,1));
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into p from public.projects where id=p_project_id;
 if not found then raise exception 'recovery_denied' using errcode='P0002'; end if;
 role_name:=public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email);
 if role_name is null then raise exception 'recovery_denied' using errcode='P0002'; end if;
 if role_name not in ('owner','editor') then raise exception 'recovery_editor_required' using errcode='42501'; end if;
 select * into r from public.work_product_recoveries where id=p_id for update;
 if found and (r.user_id<>p_actor_id or r.project_id<>p_project_id) then raise exception 'recovery_denied' using errcode='P0002'; end if;
 if p_discard then
   insert into public.work_product_recoveries(id,project_id,user_id,sequence,fields,discarded_at)
     values(p_id,p_project_id,p_actor_id,0,null,now())
     on conflict(id) do update set fields=null,discarded_at=now(),updated_at=now(),expires_at=now()+interval '24 hours';
   return jsonb_build_object('discarded',true);
 end if;
 if r.discarded_at is not null or (r.id is not null and r.expires_at<=now()) or p_sequence<=coalesce(r.sequence,0) then
   raise exception 'recovery_stale' using errcode='P0001';
 end if;
 if (p_work_product_id is null)<>(p_base_version_id is null) then raise exception 'recovery_binding' using errcode='P0001'; end if;
 if p_work_product_id is not null and not exists(select 1 from public.work_products w join public.work_product_versions v
   on v.work_product_id=w.id where w.id=p_work_product_id and w.project_id=p_project_id and v.id=p_base_version_id) then
   raise exception 'recovery_binding' using errcode='P0001';
 end if;
 if r.id is null and (select count(*) from public.work_product_recoveries where user_id=p_actor_id and project_id=p_project_id and discarded_at is null and expires_at>now())>=50 then
   raise exception 'recovery_limit' using errcode='P0001';
 end if;
 if jsonb_typeof(p_fields) is distinct from 'object' then raise exception 'recovery_fields' using errcode='P0001'; end if;
 insert into public.work_product_recoveries(id,project_id,user_id,work_product_id,base_version_id,sequence,fields)
 values(p_id,p_project_id,p_actor_id,p_work_product_id,p_base_version_id,p_sequence,p_fields)
 on conflict(id) do update set work_product_id=excluded.work_product_id,base_version_id=excluded.base_version_id,
   sequence=excluded.sequence,fields=excluded.fields,updated_at=now(),expires_at=now()+interval '24 hours'
 returning * into r;
 return to_jsonb(r)-'user_id'-'discarded_at';
end; $$;

create or replace function public.prune_work_product_recoveries(p_limit integer default 500)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare removed integer;
begin
 delete from public.work_product_recoveries where expires_at<=now() and id in
   (select id from public.work_product_recoveries where expires_at<=now() order by expires_at limit least(greatest(p_limit,1),500) for update skip locked);
 get diagnostics removed=row_count; return removed;
end; $$;
revoke all on function public.write_work_product_recovery(uuid,uuid,uuid,text,integer,uuid,uuid,jsonb,boolean),public.prune_work_product_recoveries(integer) from public,anon,authenticated;
grant execute on function public.write_work_product_recovery(uuid,uuid,uuid,text,integer,uuid,uuid,jsonb,boolean),public.prune_work_product_recoveries(integer) to service_role;

-- Migration date: 2026-12-11
create table if not exists public.research_memos (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  question text not null check (char_length(question) between 1 and 1000),
  finding text not null check (char_length(finding) between 1 and 20000),
  as_of date not null,
  passage jsonb not null check (jsonb_typeof(passage) = 'object')
);
create index if not exists research_memos_project_created on public.research_memos(project_id, created_at desc, id);
alter table public.research_memos enable row level security;
revoke all on public.research_memos from public, anon, authenticated, service_role;
grant select on public.research_memos to service_role;

create or replace function public.save_research_memo(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_memo jsonb
) returns public.research_memos
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  project public.projects%rowtype;
  memo public.research_memos%rowtype;
  actor_role text;
begin
  select * into project from public.projects where id = p_project_id for share;
  if not found then raise exception 'research_matter_missing' using errcode = 'P0002'; end if;
  actor_role := public.project_access_role(project.id, project.user_id, project.org_id, p_actor_id::text, p_actor_email);
  if actor_role is null then raise exception 'research_matter_denied' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'editor') then raise exception 'research_edit_denied' using errcode = '42501'; end if;

  insert into public.research_memos(id, project_id, created_by, question, finding, as_of, passage)
  values ((p_memo->>'id')::uuid, p_project_id, p_actor_id, p_memo->>'question',
    p_memo->>'finding', (p_memo->>'as_of')::date, p_memo->'passage')
  on conflict (id) do nothing returning * into memo;
  if found then return memo; end if;

  select * into memo from public.research_memos where id = (p_memo->>'id')::uuid and project_id = p_project_id;
  if not found then raise exception 'research_memo_missing' using errcode = 'P0002'; end if;
  if memo.created_by is distinct from p_actor_id or memo.question is distinct from p_memo->>'question'
    or memo.finding is distinct from p_memo->>'finding' or memo.as_of is distinct from (p_memo->>'as_of')::date
    or memo.passage is distinct from p_memo->'passage' then
    raise exception 'research_memo_request_conflict' using errcode = 'P0001';
  end if;
  return memo;
end;
$$;
revoke all on function public.save_research_memo(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_research_memo(uuid,uuid,text,jsonb) to service_role;

-- Migration date: 2026-12-12
create table if not exists public.research_assessments (
  id uuid primary key,
  memo_id uuid not null references public.research_memos(id) on delete cascade,
  reviewer_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  claim text not null check (char_length(claim) between 1 and 2000),
  rationale text not null check (char_length(rationale) between 1 and 4000),
  state text not null check (state in ('verified', 'unverified', 'contradicted')),
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 5),
  check (state = 'unverified' or jsonb_array_length(evidence) > 0)
);
create index if not exists research_assessments_memo_order
  on public.research_assessments(memo_id, created_at desc, id);
alter table public.research_assessments enable row level security;
revoke all on public.research_assessments from public, anon, authenticated, service_role;
grant select on public.research_assessments to service_role;

create or replace function public.save_research_assessment(
  p_project_id uuid, p_memo_id uuid, p_actor_id uuid, p_actor_email text, p_review jsonb
) returns public.research_assessments
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  memo public.research_memos%rowtype;
  project public.projects%rowtype;
  assessment public.research_assessments%rowtype;
  actor_role text;
begin
  select * into project from public.projects where id = p_project_id for share;
  if not found then raise exception 'research_matter_missing' using errcode = 'P0002'; end if;
  actor_role := public.project_access_role(project.id, project.user_id, project.org_id, p_actor_id::text, p_actor_email);
  if actor_role is null then raise exception 'research_matter_denied' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'editor') then raise exception 'research_edit_denied' using errcode = '42501'; end if;

  select * into memo from public.research_memos where id = p_memo_id and project_id = p_project_id for share;
  if not found or (memo.passage->>'source_type') is distinct from 'ontario_statute' then
    raise exception 'research_memo_missing' using errcode = 'P0002';
  end if;
  if strpos(memo.finding, p_review->>'claim') = 0 then
    raise exception 'research_claim_changed' using errcode = 'P0001';
  end if;

  insert into public.research_assessments(id, memo_id, reviewer_id, claim, rationale, state, evidence)
  values ((p_review->>'id')::uuid, p_memo_id, p_actor_id, p_review->>'claim',
    p_review->>'rationale', p_review->>'state', p_review->'evidence')
  on conflict (id) do nothing returning * into assessment;
  if found then return assessment; end if;

  select * into assessment from public.research_assessments
    where id = (p_review->>'id')::uuid and memo_id = p_memo_id;
  if not found then raise exception 'research_assessment_missing' using errcode = 'P0002'; end if;
  if assessment.reviewer_id is distinct from p_actor_id or assessment.claim is distinct from p_review->>'claim'
    or assessment.rationale is distinct from p_review->>'rationale'
    or assessment.state is distinct from p_review->>'state'
    or assessment.evidence is distinct from p_review->'evidence' then
    raise exception 'research_assessment_request_conflict' using errcode = 'P0001';
  end if;
  return assessment;
end;
$$;
revoke all on function public.save_research_assessment(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_research_assessment(uuid,uuid,uuid,text,jsonb) to service_role;

-- Migration date: 2026-12-12
alter table public.research_assessments add column if not exists claim_context text;

create or replace function public.save_research_assessment(
  p_project_id uuid, p_memo_id uuid, p_actor_id uuid, p_actor_email text, p_review jsonb
) returns public.research_assessments
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  memo public.research_memos%rowtype;
  project public.projects%rowtype;
  assessment public.research_assessments%rowtype;
  actor_role text;
begin
  select * into project from public.projects where id = p_project_id for share;
  if not found then raise exception 'research_matter_missing' using errcode = 'P0002'; end if;
  select * into memo from public.research_memos where id = p_memo_id and project_id = p_project_id for share;
  if not found or (memo.passage->>'source_type') is distinct from 'ontario_statute' then
    raise exception 'research_memo_missing' using errcode = 'P0002';
  end if;
  -- Keep the role's underlying rows stable through the insert. Grant and
  -- override inserts already take an exclusive lock on the project row.
  -- NOWAIT avoids a deadlock with an access update that already holds a row.
  if project.org_id is null then
    perform 1 from public.project_access_grants
      where project_id = p_project_id and email = lower(p_actor_email) for share nowait;
  else
    perform 1 from public.organizations where id = project.org_id for share nowait;
    perform 1 from public.org_members
      where org_id = project.org_id and user_id = p_actor_id for share nowait;
    perform 1 from public.project_org_access_overrides
      where project_id = p_project_id and user_id = p_actor_id for share nowait;
  end if;
  actor_role := public.project_access_role(project.id, project.user_id, project.org_id, p_actor_id::text, p_actor_email);
  if actor_role is null then raise exception 'research_matter_denied' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'editor') then raise exception 'research_edit_denied' using errcode = '42501'; end if;

  if coalesce(p_review->>'claim_context', '') = ''
    or strpos(memo.finding, p_review->>'claim_context') = 0
    or strpos(p_review->>'claim_context', p_review->>'claim') = 0 then
    raise exception 'research_claim_changed' using errcode = 'P0001';
  end if;

  insert into public.research_assessments(id, memo_id, reviewer_id, claim, claim_context, rationale, state, evidence)
  values ((p_review->>'id')::uuid, p_memo_id, p_actor_id, p_review->>'claim', p_review->>'claim_context',
    p_review->>'rationale', p_review->>'state', p_review->'evidence')
  on conflict (id) do nothing returning * into assessment;
  if found then return assessment; end if;

  select * into assessment from public.research_assessments
    where id = (p_review->>'id')::uuid and memo_id = p_memo_id;
  if not found then raise exception 'research_assessment_missing' using errcode = 'P0002'; end if;
  if assessment.reviewer_id is distinct from p_actor_id or assessment.claim is distinct from p_review->>'claim'
    or (assessment.claim_context is not null and assessment.claim_context is distinct from p_review->>'claim_context')
    or assessment.rationale is distinct from p_review->>'rationale'
    or assessment.state is distinct from p_review->>'state'
    or assessment.evidence is distinct from p_review->'evidence' then
    raise exception 'research_assessment_request_conflict' using errcode = 'P0001';
  end if;
  return assessment;
end;
$$;
revoke all on function public.save_research_assessment(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_research_assessment(uuid,uuid,uuid,text,jsonb) to service_role;

-- Migration date: 2026-12-15
create table if not exists public.work_product_source_replacements (
  version_id uuid not null references public.work_product_versions(id) on delete cascade,
  previous_index integer not null check (previous_index between 0 and 49),
  replacement_index integer not null check (replacement_index between 0 and 49),
  rationale text not null check (char_length(rationale) between 1 and 1000),
  recorded_by uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  primary key (version_id, previous_index)
);
alter table public.work_product_source_replacements enable row level security;
revoke all on public.work_product_source_replacements from public, anon, authenticated, service_role;

create or replace function public.review_work_product_sources(
  p_project_id uuid, p_product_id uuid, p_version_id uuid,
  p_actor_id uuid, p_actor_email text, p_replacement jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  matter public.projects%rowtype;
  product public.work_products%rowtype;
  successor public.work_product_versions%rowtype;
  predecessor public.work_product_versions%rowtype;
  actor_role text;
  previous_sources jsonb;
  replacement_sources jsonb;
  v_previous_index integer := (p_replacement->>'previous_index')::integer;
  v_replacement_index integer := (p_replacement->>'replacement_index')::integer;
  prior_source jsonb;
  new_source jsonb;
  recorded public.work_product_source_replacements%rowtype;
  links jsonb;
begin
  select * into matter from public.projects where id=p_project_id for share;
  if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  select * into product from public.work_products where id=p_product_id and project_id=p_project_id for share;
  if not found then raise exception 'work_product_missing' using errcode='P0002'; end if;
  if p_replacement is not null then
    if matter.org_id is null then
      perform 1 from public.project_access_grants
        where project_id=p_project_id and email=lower(p_actor_email) for share nowait;
    else
      perform 1 from public.organizations where id=matter.org_id for share nowait;
      perform 1 from public.org_members where org_id=matter.org_id and user_id=p_actor_id for share nowait;
      perform 1 from public.project_org_access_overrides
        where project_id=p_project_id and user_id=p_actor_id for share nowait;
    end if;
  end if;
  actor_role := public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor_id::text,p_actor_email);
  if actor_role is null then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  if p_replacement is not null and actor_role not in ('owner','editor') then
    raise exception 'work_product_edit_denied' using errcode='42501';
  end if;
  select * into successor from public.work_product_versions where work_product_id=p_product_id and id=p_version_id;
  if not found then raise exception 'work_product_version_missing' using errcode='P0002'; end if;
  select * into predecessor from public.work_product_versions
    where work_product_id=p_product_id and id=successor.based_on_version_id;
  if not found then raise exception 'work_product_predecessor_missing' using errcode='P0002'; end if;

  previous_sources := public.resolve_work_product_sources(p_project_id,p_actor_id,p_actor_email,predecessor.sources);
  replacement_sources := public.resolve_work_product_sources(p_project_id,p_actor_id,p_actor_email,successor.sources);
  if p_replacement is not null then
    prior_source := previous_sources->v_previous_index;
    new_source := replacement_sources->v_replacement_index;
    if v_previous_index not between 0 and 49 or v_replacement_index not between 0 and 49
      or prior_source is null or new_source is null then
      raise exception 'work_product_source_changed' using errcode='P0001';
    end if;
    -- Compare immutable source identity. Changing a locator alone is an edit,
    -- not evidence that a replacement document supersedes the earlier source.
    if replacement_sources @> jsonb_build_array(prior_source - 'locator')
       or previous_sources @> jsonb_build_array(new_source - 'locator') then
      raise exception 'work_product_source_changed' using errcode='P0001';
    end if;
    select * into recorded from public.work_product_source_replacements r
      where r.version_id=p_version_id and r.previous_index=v_previous_index;
    if not found then
      -- Serialize competing approvals of the same predecessor reference.
      perform 1 from public.work_products where id=p_product_id for update nowait;
      if product.current_version_id is distinct from p_version_id then
        raise exception 'work_product_version_changed' using errcode='P0001';
      end if;
      insert into public.work_product_source_replacements(version_id,previous_index,replacement_index,rationale,recorded_by)
        values (p_version_id,v_previous_index,v_replacement_index,p_replacement->>'rationale',p_actor_id)
        on conflict do nothing;
      select * into recorded from public.work_product_source_replacements r
        where r.version_id=p_version_id and r.previous_index=v_previous_index;
    end if;
    if recorded.replacement_index is distinct from v_replacement_index
       or recorded.recorded_by is distinct from p_actor_id
       or recorded.rationale is distinct from p_replacement->>'rationale' then
      raise exception 'work_product_source_replacement_conflict' using errcode='P0001';
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'previous_index',r.previous_index,'replacement_index',r.replacement_index,
    'rationale',r.rationale,'recorded_at',r.recorded_at
  ) order by r.previous_index),'[]'::jsonb) into links
  from public.work_product_source_replacements r where r.version_id=p_version_id;
  return jsonb_build_object(
    'previous_revision',predecessor.revision,'previous_sources',previous_sources,
    'replacement_sources',replacement_sources,'replacements',links,
    'can_record',product.current_version_id=p_version_id and actor_role in ('owner','editor')
  );
end;
$$;
revoke all on function public.review_work_product_sources(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.review_work_product_sources(uuid,uuid,uuid,uuid,text,jsonb) to service_role;

-- Migration date: 2026-12-15
create table if not exists public.work_product_claim_assessments (
  id uuid primary key,
  version_id uuid not null references public.work_product_versions(id) on delete cascade,
  reviewer_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  claim text not null check (char_length(claim) between 1 and 2000),
  claim_context text not null,
  rationale text not null check (char_length(rationale) between 1 and 4000),
  state text not null check (state in ('verified','unverified','contradicted')),
  source_index integer check (source_index between 0 and 49),
  text_revision uuid,
  excerpt text check (char_length(excerpt) between 1 and 4000),
  check ((source_index is not null and text_revision is not null and excerpt is not null)
      or (state='unverified' and source_index is null and text_revision is null and excerpt is null))
);
create index if not exists work_product_claim_assessments_history
  on public.work_product_claim_assessments(version_id,created_at desc,id);
alter table public.work_product_claim_assessments enable row level security;
revoke all on public.work_product_claim_assessments from public,anon,authenticated,service_role;

-- Resolve a passage solely within the authorized, immutable draft source. Keep
-- the matched document, version and text generation locked through the write.
create or replace function public.work_product_claim_passage(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_ref jsonb, p_excerpt text
) returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  resolved uuid;
begin
  select t.source_revision into resolved
  from public.documents d join public.document_versions v on v.document_id=d.id
    join public.document_version_texts t on t.version_id=v.id and t.source_revision=v.text_revision
  where d.id=(p_ref->>'document_id')::uuid and d.project_id=p_project_id and d.archived_at is null
    and v.id=(p_ref->>'version_id')::uuid and v.deleted_at is null and v.storage_path is not null
    and v.content_sha256=p_ref->>'content_sha256' and t.source_sha256=v.content_sha256
    and t.status='ready' and t.extractor_version=1 and strpos(t.text_content,p_excerpt)>0
    and public.document_text_access(d.id,p_actor_id::text,p_actor_email)
  for share of d,v,t;
  return resolved;
end;
$$;
revoke all on function public.work_product_claim_passage(uuid,uuid,text,jsonb,text) from public,anon,authenticated;

create or replace function public.review_work_product_claims(
  p_project_id uuid,p_product_id uuid,p_version_id uuid,p_actor_id uuid,p_actor_email text,
  p_before uuid,p_assessment jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  matter public.projects%rowtype;
  product public.work_products%rowtype;
  draft public.work_product_versions%rowtype;
  existing public.work_product_claim_assessments%rowtype;
  cursor_row public.work_product_claim_assessments%rowtype;
  entry public.work_product_claim_assessments%rowtype;
  actor_role text;
  selected_index integer := (p_assessment->>'source_index')::integer;
  text_generation uuid;
  request_id uuid := (p_assessment->>'id')::uuid;
  row_data jsonb;
  rows jsonb := '[]'::jsonb;
  next_cursor uuid;
begin
  select * into matter from public.projects where id=p_project_id for share;
  if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  select * into product from public.work_products where id=p_product_id and project_id=p_project_id for share;
  if not found then raise exception 'work_product_missing' using errcode='P0002'; end if;
  if p_assessment is not null then
    if matter.org_id is null then
      perform 1 from public.project_access_grants
        where project_id=p_project_id and email=lower(p_actor_email) for share nowait;
    else
      perform 1 from public.organizations where id=matter.org_id for share nowait;
      perform 1 from public.org_members where org_id=matter.org_id and user_id=p_actor_id for share nowait;
      perform 1 from public.project_org_access_overrides
        where project_id=p_project_id and user_id=p_actor_id for share nowait;
    end if;
  end if;
  actor_role := public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor_id::text,p_actor_email);
  if actor_role is null then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  if p_assessment is not null and actor_role not in ('owner','editor') then
    raise exception 'work_product_edit_denied' using errcode='42501';
  end if;
  select * into draft from public.work_product_versions where work_product_id=p_product_id and id=p_version_id;
  if not found then raise exception 'work_product_version_missing' using errcode='P0002'; end if;

  if p_assessment is not null then
    if coalesce(p_assessment->>'claim_context','')=''
      or strpos(draft.body,p_assessment->>'claim_context')=0
      or strpos(p_assessment->>'claim_context',p_assessment->>'claim')=0 then
      raise exception 'work_product_claim_changed' using errcode='P0001';
    end if;
    if selected_index is not null then
      if selected_index not between 0 and 49 or draft.sources->selected_index is null then
        raise exception 'work_product_claim_source_changed' using errcode='P0001';
      end if;
      text_generation := public.work_product_claim_passage(p_project_id,p_actor_id,p_actor_email,
        draft.sources->selected_index,p_assessment->>'excerpt');
      if text_generation is null then raise exception 'work_product_claim_source_changed' using errcode='P0001'; end if;
    end if;
    select * into existing from public.work_product_claim_assessments where id=request_id;
    if not found then
      if product.current_version_id is distinct from p_version_id then
        raise exception 'work_product_version_changed' using errcode='P0001';
      end if;
      insert into public.work_product_claim_assessments(id,version_id,reviewer_id,claim,claim_context,rationale,state,source_index,text_revision,excerpt)
      values (request_id,p_version_id,p_actor_id,p_assessment->>'claim',p_assessment->>'claim_context',
        p_assessment->>'rationale',p_assessment->>'state',selected_index,text_generation,p_assessment->>'excerpt')
        on conflict do nothing;
      select * into existing from public.work_product_claim_assessments where id=request_id;
    end if;
    if existing.version_id is distinct from p_version_id or existing.reviewer_id is distinct from p_actor_id
      or existing.claim is distinct from p_assessment->>'claim' or existing.claim_context is distinct from p_assessment->>'claim_context'
      or existing.rationale is distinct from p_assessment->>'rationale' or existing.state is distinct from p_assessment->>'state'
      or existing.source_index is distinct from selected_index or existing.text_revision is distinct from text_generation
      or existing.excerpt is distinct from p_assessment->>'excerpt' then
      raise exception 'work_product_claim_request_conflict' using errcode='P0001';
    end if;
  end if;

  if p_before is not null then
    select * into cursor_row from public.work_product_claim_assessments where version_id=p_version_id and id=p_before;
    if not found then raise exception 'work_product_claim_cursor_missing' using errcode='P0002'; end if;
  end if;
  for entry in
    select * from public.work_product_claim_assessments a where a.version_id=p_version_id and (
      p_before is null or a.created_at<cursor_row.created_at or (a.created_at=cursor_row.created_at and a.id>cursor_row.id)
    ) order by a.created_at desc,a.id limit 21
  loop
    if jsonb_array_length(rows)=20 then
      next_cursor := (rows->19->>'id')::uuid;
      exit;
    end if;
    row_data := jsonb_build_object('id',entry.id,'reviewer_id',entry.reviewer_id,'created_at',entry.created_at,'state',entry.state);
    if entry.source_index is not null and public.work_product_claim_passage(p_project_id,p_actor_id,p_actor_email,
      draft.sources->entry.source_index,entry.excerpt) is distinct from entry.text_revision then
      row_data := row_data || jsonb_build_object('evidence_status','unavailable');
    else
      row_data := row_data || jsonb_build_object('claim',entry.claim,'claim_context',entry.claim_context,
        'rationale',entry.rationale,'excerpt',entry.excerpt,'source_index',entry.source_index,
        'evidence_status',case
          when exists(select 1 from public.work_product_source_replacements r join public.work_product_versions next on next.id=r.version_id
            where next.work_product_id=p_product_id and next.based_on_version_id=p_version_id and r.previous_index=entry.source_index) then 'superseded'
          when p_version_id is distinct from product.current_version_id then 'historical'
          else 'current' end);
    end if;
    rows := rows || jsonb_build_array(row_data);
  end loop;
  return jsonb_build_object('items',rows,'next_cursor',next_cursor,
    'can_record',product.current_version_id=p_version_id and actor_role in ('owner','editor'));
end;
$$;
revoke all on function public.review_work_product_claims(uuid,uuid,uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.review_work_product_claims(uuid,uuid,uuid,uuid,text,uuid,jsonb) to service_role;

-- Migration date: 2026-12-15
alter table public.work_product_claim_assessments add column if not exists missing_source text;

alter table public.work_product_claim_assessments drop constraint if exists work_product_claim_missing_source;
alter table public.work_product_claim_assessments add constraint work_product_claim_missing_source
  check (missing_source is null or (
    char_length(btrim(missing_source)) between 1 and 200 and
    state='unverified' and source_index is null and text_revision is null and excerpt is null
  ));

create or replace function public.review_work_product_claims(
  p_project_id uuid,p_product_id uuid,p_version_id uuid,p_actor_id uuid,p_actor_email text,
  p_before uuid,p_assessment jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  matter public.projects%rowtype;
  product public.work_products%rowtype;
  draft public.work_product_versions%rowtype;
  existing public.work_product_claim_assessments%rowtype;
  cursor_row public.work_product_claim_assessments%rowtype;
  entry public.work_product_claim_assessments%rowtype;
  actor_role text;
  selected_index integer := (p_assessment->>'source_index')::integer;
  text_generation uuid;
  request_id uuid := (p_assessment->>'id')::uuid;
  row_data jsonb;
  rows jsonb := '[]'::jsonb;
  next_cursor uuid;
begin
  select * into matter from public.projects where id=p_project_id for share;
  if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  select * into product from public.work_products where id=p_product_id and project_id=p_project_id for share;
  if not found then raise exception 'work_product_missing' using errcode='P0002'; end if;
  if p_assessment is not null then
    if matter.org_id is null then
      perform 1 from public.project_access_grants
        where project_id=p_project_id and email=lower(p_actor_email) for share nowait;
    else
      perform 1 from public.organizations where id=matter.org_id for share nowait;
      perform 1 from public.org_members where org_id=matter.org_id and user_id=p_actor_id for share nowait;
      perform 1 from public.project_org_access_overrides
        where project_id=p_project_id and user_id=p_actor_id for share nowait;
    end if;
  end if;
  actor_role := public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor_id::text,p_actor_email);
  if actor_role is null then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  if p_assessment is not null and actor_role not in ('owner','editor') then
    raise exception 'work_product_edit_denied' using errcode='42501';
  end if;
  select * into draft from public.work_product_versions where work_product_id=p_product_id and id=p_version_id;
  if not found then raise exception 'work_product_version_missing' using errcode='P0002'; end if;

  if p_assessment is not null then
    if coalesce(p_assessment->>'claim_context','')=''
      or strpos(draft.body,p_assessment->>'claim_context')=0
      or strpos(p_assessment->>'claim_context',p_assessment->>'claim')=0 then
      raise exception 'work_product_claim_changed' using errcode='P0001';
    end if;
    if selected_index is not null then
      if selected_index not between 0 and 49 or draft.sources->selected_index is null then
        raise exception 'work_product_claim_source_changed' using errcode='P0001';
      end if;
      text_generation := public.work_product_claim_passage(p_project_id,p_actor_id,p_actor_email,
        draft.sources->selected_index,p_assessment->>'excerpt');
      if text_generation is null then raise exception 'work_product_claim_source_changed' using errcode='P0001'; end if;
    end if;
    select * into existing from public.work_product_claim_assessments where id=request_id;
    if not found then
      if product.current_version_id is distinct from p_version_id then
        raise exception 'work_product_version_changed' using errcode='P0001';
      end if;
      insert into public.work_product_claim_assessments(id,version_id,reviewer_id,claim,claim_context,rationale,state,source_index,text_revision,excerpt,missing_source)
      values (request_id,p_version_id,p_actor_id,p_assessment->>'claim',p_assessment->>'claim_context',
        p_assessment->>'rationale',p_assessment->>'state',selected_index,text_generation,p_assessment->>'excerpt',p_assessment->>'missing_source')
        on conflict do nothing;
      select * into existing from public.work_product_claim_assessments where id=request_id;
    end if;
    if existing.version_id is distinct from p_version_id or existing.reviewer_id is distinct from p_actor_id
      or existing.claim is distinct from p_assessment->>'claim' or existing.claim_context is distinct from p_assessment->>'claim_context'
      or existing.rationale is distinct from p_assessment->>'rationale' or existing.state is distinct from p_assessment->>'state'
      or existing.source_index is distinct from selected_index or existing.text_revision is distinct from text_generation
      or existing.excerpt is distinct from p_assessment->>'excerpt'
      or existing.missing_source is distinct from p_assessment->>'missing_source' then
      raise exception 'work_product_claim_request_conflict' using errcode='P0001';
    end if;
  end if;

  if p_before is not null then
    select * into cursor_row from public.work_product_claim_assessments where version_id=p_version_id and id=p_before;
    if not found then raise exception 'work_product_claim_cursor_missing' using errcode='P0002'; end if;
  end if;
  for entry in
    select * from public.work_product_claim_assessments a where a.version_id=p_version_id and (
      p_before is null or a.created_at<cursor_row.created_at or (a.created_at=cursor_row.created_at and a.id>cursor_row.id)
    ) order by a.created_at desc,a.id limit 21
  loop
    if jsonb_array_length(rows)=20 then
      next_cursor := (rows->19->>'id')::uuid;
      exit;
    end if;
    row_data := jsonb_build_object('id',entry.id,'reviewer_id',entry.reviewer_id,'created_at',entry.created_at,'state',entry.state);
    if entry.missing_source is not null then
      row_data := row_data || jsonb_build_object('evidence_status','unavailable',
        'missing_source',entry.missing_source,'claim',entry.claim,
        'claim_context',entry.claim_context,'rationale',entry.rationale);
    elsif entry.source_index is not null and public.work_product_claim_passage(p_project_id,p_actor_id,p_actor_email,
      draft.sources->entry.source_index,entry.excerpt) is distinct from entry.text_revision then
      row_data := row_data || jsonb_build_object('evidence_status','unavailable');
    else
      row_data := row_data || jsonb_build_object('claim',entry.claim,'claim_context',entry.claim_context,
        'rationale',entry.rationale,'excerpt',entry.excerpt,'source_index',entry.source_index,
        'evidence_status',case
          when exists(select 1 from public.work_product_source_replacements r join public.work_product_versions next on next.id=r.version_id
            where next.work_product_id=p_product_id and next.based_on_version_id=p_version_id and r.previous_index=entry.source_index) then 'superseded'
          when p_version_id is distinct from product.current_version_id then 'historical'
          else 'current' end);
    end if;
    rows := rows || jsonb_build_array(row_data);
  end loop;
  return jsonb_build_object('items',rows,'next_cursor',next_cursor,
    'can_record',product.current_version_id=p_version_id and actor_role in ('owner','editor'));
end;
$$;
revoke all on function public.review_work_product_claims(uuid,uuid,uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.review_work_product_claims(uuid,uuid,uuid,uuid,text,uuid,jsonb) to service_role;

-- Migration date: 2026-12-15
alter table public.research_memos add column if not exists based_on_memo_id uuid
  references public.research_memos(id) on delete set null;

create or replace function public.save_research_memo(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_memo jsonb
) returns public.research_memos
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  project public.projects%rowtype;
  memo public.research_memos%rowtype;
  actor_role text;
  predecessor public.research_memos%rowtype;
  predecessor_id uuid := (p_memo->>'based_on_memo_id')::uuid;
begin
  select * into project from public.projects where id = p_project_id for share;
  if not found then raise exception 'research_matter_missing' using errcode = 'P0002'; end if;
  actor_role := public.project_access_role(project.id, project.user_id, project.org_id, p_actor_id::text, p_actor_email);
  if actor_role is null then raise exception 'research_matter_denied' using errcode = 'P0002'; end if;
  if actor_role not in ('owner', 'editor') then raise exception 'research_edit_denied' using errcode = '42501'; end if;

  if predecessor_id is not null then
    select * into predecessor from public.research_memos
      where id = predecessor_id and project_id = p_project_id for share;
    if not found then raise exception 'research_memo_missing' using errcode = 'P0002'; end if;
    if predecessor.as_of = (p_memo->>'as_of')::date
      or (predecessor.passage->>'source_id') is distinct from (p_memo->'passage'->>'source_id') then
      raise exception 'research_successor_scope_invalid' using errcode = 'P0001';
    end if;
  end if;

  insert into public.research_memos(id, project_id, created_by, question, finding, as_of, passage, based_on_memo_id)
  values ((p_memo->>'id')::uuid, p_project_id, p_actor_id, p_memo->>'question',
    p_memo->>'finding', (p_memo->>'as_of')::date, p_memo->'passage', predecessor_id)
  on conflict (id) do nothing returning * into memo;
  if found then return memo; end if;

  select * into memo from public.research_memos where id = (p_memo->>'id')::uuid and project_id = p_project_id;
  if not found then raise exception 'research_memo_missing' using errcode = 'P0002'; end if;
  if memo.created_by is distinct from p_actor_id or memo.question is distinct from p_memo->>'question'
    or memo.finding is distinct from p_memo->>'finding' or memo.as_of is distinct from (p_memo->>'as_of')::date
    or memo.passage is distinct from p_memo->'passage'
    or memo.based_on_memo_id is distinct from predecessor_id then
    raise exception 'research_memo_request_conflict' using errcode = 'P0001';
  end if;
  return memo;
end;
$$;
revoke all on function public.save_research_memo(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_research_memo(uuid,uuid,text,jsonb) to service_role;

-- Migration date: 2026-12-17
create table if not exists public.work_product_notice_evidence (
  version_id uuid primary key references public.work_product_versions(id) on delete cascade,
  origin_version_id uuid not null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object')
);
alter table public.work_product_notice_evidence enable row level security;
revoke all on public.work_product_notice_evidence from public, anon, authenticated, service_role;

-- The selected rule alone is fingerprinted. Its siblings can change without
-- disturbing the snapshot. The document head and cited version can differ.
create or replace function public.work_product_notice_evidence_snapshot(
  p_project_id uuid, p_actor_id uuid, p_actor_email text,
  p_playbook_id uuid, p_rule_id text, p_sources jsonb, p_rule jsonb
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  book public.playbooks%rowtype;
  matched_rules jsonb;
  selected_rule jsonb;
  ref jsonb;
  head_id uuid;
  refs jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources) <> 2 then
    raise exception 'notice_evidence_invalid' using errcode='P0001';
  end if;
  select b.* into book from public.playbooks b join public.projects p on p.id=p_project_id
    where b.id=p_playbook_id and b.org_id is not distinct from p.org_id
    for share of b nowait;
  if not found then raise exception 'notice_rule_unavailable' using errcode='P0001'; end if;
  select jsonb_agg(rule) into matched_rules from (
    select value as rule from jsonb_array_elements(book.content_json->'rules')
    union all
    select rule.value from jsonb_array_elements(book.content_json->'topics') topic
      cross join lateral jsonb_array_elements(topic.value->'rules') rule
  ) all_rules where rule->>'id'=p_rule_id;
  if coalesce(jsonb_array_length(matched_rules),0) <> 1 then
    raise exception 'notice_rule_unavailable' using errcode='P0001';
  end if;
  selected_rule := jsonb_build_object('name',book.name,'rule',matched_rules->0);
  if p_rule is not null and p_rule is distinct from selected_rule then
    raise exception 'notice_rule_changed' using errcode='P0001';
  end if;
  for ref in select value from jsonb_array_elements(p_sources) order by value->>'document_id',value->>'version_id' loop
    select d.current_version_id into head_id
    from public.documents d join public.document_versions v on v.document_id=d.id
      join public.document_version_texts t on t.version_id=v.id and t.source_revision=v.text_revision
    where d.id=(ref->>'document_id')::uuid and d.project_id=p_project_id
      and d.archived_at is null and d.current_version_id is not null
      and v.id=(ref->>'version_id')::uuid and v.deleted_at is null and v.storage_path is not null
      and v.content_sha256=ref->>'content_sha256' and t.source_sha256=v.content_sha256
      and t.source_revision=(ref->>'text_revision')::uuid and t.status='ready' and t.extractor_version=1
      and coalesce(t.textless_page_count,0)=0
      and public.document_text_access(d.id,p_actor_id::text,p_actor_email)
    for share of d,v,t nowait;
    if not found then raise exception 'notice_source_changed' using errcode='P0001'; end if;
    refs := refs || jsonb_build_array(jsonb_build_object(
      'document_id',ref->'document_id','version_id',ref->'version_id',
      'content_sha256',ref->'content_sha256','text_revision',ref->'text_revision',
      'head_version_id',head_id));
  end loop;
  return jsonb_build_object('playbook_id',p_playbook_id,'rule_id',p_rule_id,
    'rule_sha256',encode(sha256(convert_to(selected_rule::text,'UTF8')),'hex'),'sources',refs);
end;
$$;
revoke all on function public.work_product_notice_evidence_snapshot(uuid,uuid,text,uuid,text,jsonb,jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.capture_work_product_notice_evidence(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_playbook_id uuid, p_rule_id text,
  p_sources jsonb, p_rule jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  matter public.projects%rowtype;
  book public.playbooks%rowtype;
  actor_role text;
  org_role text;
  book_grant text;
begin
  select * into matter from public.projects where id=p_project_id for share nowait;
  if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  if matter.org_id is null then
    perform 1 from public.project_access_grants where project_id=p_project_id and email=lower(p_actor_email) for share nowait;
  else
    perform 1 from public.organizations where id=matter.org_id and deleted_at is null for share nowait;
    if not found then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
    select role into org_role from public.org_members where org_id=matter.org_id and user_id=p_actor_id for share nowait;
    perform 1 from public.project_org_access_overrides where project_id=p_project_id and user_id=p_actor_id for share nowait;
  end if;
  actor_role := public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor_id::text,p_actor_email);
  if actor_role is null then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
  if actor_role not in ('owner','editor') then raise exception 'work_product_edit_denied' using errcode='42501'; end if;

  select * into book from public.playbooks where id=p_playbook_id and org_id is not distinct from matter.org_id for share nowait;
  if not found then raise exception 'notice_rule_unavailable' using errcode='P0001'; end if;
  if matter.org_id is null then
    select role into book_grant from public.playbook_shares
      where playbook_id=p_playbook_id and shared_with_email=lower(trim(p_actor_email)) for share nowait;
  else
    if org_role is null then raise exception 'work_product_matter_denied' using errcode='P0002'; end if;
    select role into book_grant from public.playbook_org_access_overrides
      where playbook_id=p_playbook_id and user_id=p_actor_id for share nowait;
  end if;
  if book.user_id is distinct from p_actor_id and book_grant is distinct from 'owner'
      and not coalesce(org_role='owner' and book.visibility='organization',false) then
    raise exception 'notice_playbook_owner_required' using errcode='42501';
  end if;
  return public.work_product_notice_evidence_snapshot(
    p_project_id,p_actor_id,p_actor_email,p_playbook_id,p_rule_id,p_sources,p_rule);
end;
$$;

create or replace function public.save_work_product_notice_report(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_payload jsonb,
  p_origin_product_id uuid, p_origin_version_id uuid, p_snapshot jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  live_snapshot jsonb;
  origin_sources jsonb;
  recorded public.work_product_notice_evidence%rowtype;
  saved jsonb;
  report_id uuid;
  pinned jsonb;
begin
  live_snapshot := public.capture_work_product_notice_evidence(p_project_id,p_actor_id,p_actor_email,
    (p_snapshot->>'playbook_id')::uuid,p_snapshot->>'rule_id',p_snapshot->'sources',null);
  if live_snapshot is distinct from p_snapshot then
    raise exception 'notice_evidence_changed' using errcode='P0001';
  end if;
  select v.sources into origin_sources from public.work_products p
    join public.work_product_versions v on v.id=p.current_version_id and v.work_product_id=p.id
    where p.id=p_origin_product_id and p.project_id=p_project_id and v.id=p_origin_version_id
    for share of p nowait;
  if not found then raise exception 'notice_origin_changed' using errcode='P0001'; end if;
  select jsonb_agg(value - 'head_version_id' - 'text_revision' order by value->>'document_id',value->>'version_id')
    into pinned from jsonb_array_elements(live_snapshot->'sources');
  if jsonb_array_length(p_payload->'sources') is distinct from 2
    or exists (select 1 from jsonb_array_elements(pinned) ref where not origin_sources @> jsonb_build_array(ref.value))
    or pinned is distinct from (select jsonb_agg(value - 'locator' order by value->>'document_id',value->>'version_id')
      from jsonb_array_elements(p_payload->'sources')) then
    raise exception 'notice_origin_evidence_changed' using errcode='P0001';
  end if;
  saved := public.save_work_product_version(p_project_id,null,p_actor_id,p_actor_email,p_payload);
  report_id := (saved->'version'->>'id')::uuid;
  if not (saved->>'idempotent')::boolean then
    insert into public.work_product_notice_evidence(version_id,origin_version_id,snapshot)
      values(report_id,p_origin_version_id,live_snapshot);
  end if;
  select * into recorded from public.work_product_notice_evidence where version_id=report_id;
  if recorded.snapshot is distinct from live_snapshot or recorded.origin_version_id is distinct from p_origin_version_id then
    raise exception 'notice_report_request_conflict' using errcode='P0001';
  end if;
  return saved;
end;
$$;

create or replace function public.read_work_product_notice_evidence_status(
  p_project_id uuid, p_actor_id uuid, p_actor_email text, p_version_id uuid
) returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare
  saved jsonb;
  live_snapshot jsonb;
begin
  select n.snapshot into saved from public.work_product_notice_evidence n
    join public.work_product_versions v on v.id=n.version_id
    join public.work_products w on w.id=v.work_product_id
    join public.projects p on p.id=w.project_id
    where n.version_id=p_version_id and p.id=p_project_id and p.archived_at is null
      and public.project_access_role(p.id,p.user_id,p.org_id,p_actor_id::text,p_actor_email) is not null;
  if not found then return null; end if;
  live_snapshot := public.work_product_notice_evidence_snapshot(p_project_id,p_actor_id,p_actor_email,
    (saved->>'playbook_id')::uuid,saved->>'rule_id',saved->'sources',null);
  if saved=live_snapshot then return 'current'; end if;
  return 'changed_or_unavailable';
exception when sqlstate 'P0001' or lock_not_available then
  return 'changed_or_unavailable';
end;
$$;

revoke all on function public.capture_work_product_notice_evidence(uuid,uuid,text,uuid,text,jsonb,jsonb),
  public.save_work_product_notice_report(uuid,uuid,text,jsonb,uuid,uuid,jsonb),
  public.read_work_product_notice_evidence_status(uuid,uuid,text,uuid)
  from public, anon, authenticated;
grant execute on function public.capture_work_product_notice_evidence(uuid,uuid,text,uuid,text,jsonb,jsonb),
  public.save_work_product_notice_report(uuid,uuid,text,jsonb,uuid,uuid,jsonb),
  public.read_work_product_notice_evidence_status(uuid,uuid,text,uuid)
  to service_role;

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

-- Migration date: 2026-12-19
-- A private draft is never a queue payload. The bounded trail contains only outcomes.
create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  request_id uuid not null,
  definition jsonb not null,
  input jsonb not null,
  original_digest text not null,
  status text not null check (status in ('queued','running','review','partial','failed','cancelled','completed')),
  revision integer not null default 1 check (revision between 1 and 5),
  job_id uuid not null unique,
  checkpoint text,
  review_until timestamptz,
  memo_id uuid,
  events jsonb not null default '[]',
  created_at timestamptz not null default clock_timestamp(),
  unique (actor_id, project_id, request_id)
);
create index if not exists agent_runs_history on public.agent_runs(actor_id,project_id,created_at desc,id desc);
alter table public.agent_runs enable row level security;
revoke all on public.agent_runs from public, anon, authenticated, service_role;

-- Both the worker and the decision transaction resolve the complete source set.
-- Never accept source text from the browser or copy text to the run trail.
create or replace function public.research_run_sources(draft jsonb, catalog jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  with selected as (
    select passage, ord from jsonb_array_elements(catalog) with ordinality as s(passage,ord)
    where passage->>'version_id' = draft->>'version_id'
      and passage->>'effective_from' <= draft->>'as_of' and draft->>'as_of' < passage->>'effective_until'
  )
  select case when jsonb_agg(jsonb_build_object('source_id',passage->>'source_id',
    'version_id',passage->>'version_id','section_id',passage->>'section_id',
    'content_sha256',encode(sha256(convert_to(passage->>'text','UTF8')),'hex')) order by ord) = draft->'evidence'
    and bool_and(passage->>'content_sha256' = encode(sha256(convert_to(passage->>'text','UTF8')),'hex'))
    then jsonb_agg(passage order by ord) end from selected;
$$;
revoke all on function public.research_run_sources(jsonb,jsonb) from public,anon,authenticated;

-- The queue's own failure sweep also reaches this trigger if a worker dies on its last claim.
create or replace function public.record_research_attempt() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_runs set status = case new.status when 'pending' then 'queued' else new.status end,
    events = events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'revision',revision,
      'attempt',new.attempts,'event',case new.status when 'running' then 'checking'
        when 'pending' then 'rescheduled' else 'worker_failed' end))
  where job_id = new.id and status in ('queued','running');
  return new;
end;
$$;
revoke all on function public.record_research_attempt() from public,anon,authenticated;
drop trigger if exists record_research_attempt on public.db_jobs;
create trigger record_research_attempt after update of status on public.db_jobs
  for each row when (new.kind='research.run' and new.status in ('running','failed','pending'))
  execute function public.record_research_attempt();

-- Include the entire resolved source metadata as well as the ordered content hashes.
create or replace function public.research_checkpoint(r public.agent_runs, sources jsonb)
returns text language sql immutable strict set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_array(r.id,r.actor_id,r.org_id,r.project_id,
    r.revision,r.definition,r.input,sources)::text,'UTF8')),'hex');
$$;
revoke all on function public.research_checkpoint(public.agent_runs,jsonb) from public,anon,authenticated;

create or replace function public.check_research_run(
  p_job uuid, p_attempt integer, p_claimed_at timestamptz, p_project uuid, p_catalog jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.db_jobs%rowtype;
  r public.agent_runs%rowtype;
  project public.projects%rowtype;
  sources jsonb;
  outcome text;
  gate text;
begin
  select * into job from public.db_jobs where id=p_job and kind='research.run' and status='running'
    and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return; end if;
  select * into r from public.agent_runs where job_id=job.id and status='running' for update;
  if not found then return; end if;
  select * into project from public.projects where id=r.project_id for share;
  if job.claimed_at <= clock_timestamp()-interval '600 seconds' then
    raise exception 'expired_run_claim';
  end if;
  if r.project_id is distinct from p_project or project.org_id is distinct from r.org_id
    or coalesce(public.project_access_role(project.id, project.user_id, project.org_id, r.actor_id::text,
        (select email from auth.users where id=r.actor_id)), '') not in ('owner','editor') then
    outcome := 'access_changed';
  else
    sources := public.research_run_sources(r.input,p_catalog);
    if r.definition->>'policy' is distinct from 'research-review@1' or sources is null then
      outcome := 'source_changed';
    else
      outcome := 'checked';
      gate := public.research_checkpoint(r,sources);
    end if;
  end if;
  update public.agent_runs set status=case when gate is null then 'partial' else 'review' end,
    checkpoint=gate,review_until=case when gate is not null then clock_timestamp()+interval '30 minutes' end,
    events=events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'revision',revision,
      'event',outcome,'attempt',p_attempt))
    where id=r.id;
end;
$$;
revoke all on function public.check_research_run(uuid,integer,timestamptz,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.check_research_run(uuid,integer,timestamptz,uuid,jsonb) to service_role;

create or replace function public.research_run(
  p_project uuid, p_actor uuid, p_action text, p_id uuid, p_data jsonb, p_catalog jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  project public.projects%rowtype;
  actor_email text;
  r public.agent_runs%rowtype;
  draft jsonb;
  fingerprint text;
  sources jsonb;
  snapshot jsonb;
  event_name text;
  definition_v1 constant jsonb := '{"workflow":"research-memo@1","agent":"research@1","skill":"pin-sources@1",
    "policy":"research-review@1","provider":null,"model":null,"tokens":0,"cost":0}';
begin
  -- Lock the run before the Matter, matching the worker. A waiting read or decision
  -- must not hold up a role change. Resolve current authority after that wait.
  if p_action not in ('start','list') then
    select * into strict r from public.agent_runs where id=p_id and actor_id=p_actor and project_id=p_project
      and definition=definition_v1 for update;
  end if;
  select * into project from public.projects where id=p_project for share;
  if r.id is not null and r.org_id is distinct from project.org_id then raise no_data_found; end if;
  select email into actor_email from auth.users where id=p_actor;
  if not found or project.id is null or coalesce(public.project_access_role(
    project.id,project.user_id,project.org_id,p_actor::text,actor_email),'') not in ('editor','owner') then
    raise no_data_found;
  end if;
  if p_action='list' then
    return (select coalesce(jsonb_agg(summary order by created_at desc,id desc),'[]') from (
      select id,status,created_at,input->>'question' as question from public.agent_runs
      where actor_id=p_actor and project_id=p_project and org_id is not distinct from project.org_id
        and definition=definition_v1 order by created_at desc,id desc limit 25
    ) summary);
  elsif p_action='start' then
    draft := p_data - 'id';
    if public.research_run_sources(draft,p_catalog) is null then raise exception 'source_changed'; end if;
    fingerprint := encode(sha256(convert_to(draft::text,'UTF8')),'hex');
    insert into public.agent_runs(actor_id,project_id,org_id,request_id,definition,input,original_digest,status,job_id)
      values (p_actor,p_project,project.org_id,(p_data->>'id')::uuid,definition_v1,draft,fingerprint,'queued',gen_random_uuid())
      on conflict (actor_id,project_id,request_id) do nothing returning * into r;
    if found then
      event_name := 'started';
    else
      select * into strict r from public.agent_runs where actor_id=p_actor and project_id=p_project
        and request_id=(p_data->>'id')::uuid and org_id is not distinct from project.org_id and definition=definition_v1;
      if r.original_digest <> fingerprint then raise exception 'request_conflict'; end if;
    end if;
  else
    if p_action='read' then null;
    elsif r.revision is distinct from (p_data->>'revision')::integer then raise exception 'stale_revision';
    elsif p_action='cancel' and r.status <> 'completed' then
      if r.status <> 'cancelled' then
        r.status := 'cancelled';
        r.checkpoint := null;
        event_name := 'cancelled';
      end if;
    elsif p_action='approve' and r.status in ('review','completed')
      and r.checkpoint is not null and r.checkpoint=p_data->>'checkpoint' then
      if r.status='review' then
        sources := public.research_run_sources(r.input,p_catalog);
        if public.research_checkpoint(r,sources) is distinct from r.checkpoint
          or r.review_until is null or r.review_until <= clock_timestamp() then
          r.status := 'partial';
          r.checkpoint := null;
          event_name := case when r.review_until <= clock_timestamp() then 'expired' else 'source_changed' end;
        else
          snapshot := sources->0;
          if jsonb_array_length(sources)>1 then
            snapshot := snapshot || jsonb_build_object('supporting_passages',sources-0);
          end if;
          r.memo_id := gen_random_uuid();
          perform public.save_research_memo(p_project,p_actor,actor_email,
            r.input || jsonb_build_object('id',r.memo_id,'passage',snapshot));
          r.status := 'completed';
          event_name := 'approved';
        end if;
      end if;
    elsif r.revision < 5 and (
      (p_action='revise' and r.status='review' and r.checkpoint=p_data->>'checkpoint')
      or (p_action='retry' and r.status in ('partial','failed'))) then
      if p_action='revise' then
        r.input := jsonb_set(r.input,'{finding}',p_data->'finding');
        event_name := 'revised';
      else event_name := 'retried'; end if;
      r.status := 'queued';
      r.job_id := gen_random_uuid();
      r.revision := r.revision + 1;
      r.checkpoint := null;
      r.review_until := null;
    else raise exception 'run_conflict';
    end if;
  end if;
  if event_name is not null then
    update public.agent_runs set status=r.status,input=r.input,revision=r.revision,checkpoint=r.checkpoint,
      review_until=r.review_until,job_id=r.job_id,memo_id=r.memo_id,
      events=r.events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'revision',r.revision,
        'event',event_name,'reviewer',p_actor,'checkpoint',p_data->>'checkpoint'))
      where id=r.id returning * into r;
    if r.status='queued' then
      insert into public.db_jobs(id,kind,payload,max_attempts)
        values(r.job_id,'research.run',jsonb_build_object('projectId',p_project),3);
    end if;
  end if;
  return jsonb_build_object('id',r.id,'status',r.status,'revision',r.revision,'created_at',r.created_at,
    'checkpoint',r.checkpoint,'review_until',r.review_until,'events',r.events,'input',r.input,
    'memo_id',r.memo_id,'passages',coalesce(public.research_run_sources(r.input,p_catalog),'[]'));
end;
$$;
revoke all on function public.research_run(uuid,uuid,text,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.research_run(uuid,uuid,text,uuid,jsonb,jsonb) to service_role;

-- Migration date: 2026-12-19
-- One logical file operation (ordinal 1) per completed synthetic research run.
-- The disposable destination and its ledger are deliberately absent from this migration.
create table if not exists public.agent_filings (
  run_id uuid primary key references public.agent_runs(id) on delete cascade,
  call_key text not null unique,
  payload text not null,
  digest text not null,
  checkpoint text not null,
  expires_at timestamptz not null,
  approved_by uuid,
  state text not null check (state in ('review','queued','dispatching','partial','recorded','completed','cancelled','expired','blocked')),
  stop_requested boolean not null default false,
  lookup_only boolean not null default false,
  job_id uuid unique,
  receipt uuid unique,
  events jsonb not null default '[]'
);
alter table public.agent_filings enable row level security;
revoke all on public.agent_filings from public, anon, authenticated, service_role;

-- Resolve the exact approved revision again, including its pinned evidence and attribution.
create or replace function public.research_filing_payload(r public.agent_runs, catalog jsonb)
returns text language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'operation','File memo','destination','Isolated test archive','recipient','Synthetic review team',
    'revision',r.revision,'content',jsonb_build_object('question',m.question,'finding',m.finding,
      'as_of',m.as_of,'evidence',r.input->'evidence')
  )::text
  from public.research_memos m
  where m.id=r.memo_id and m.project_id=r.project_id and m.created_by=r.actor_id
    and r.status='completed' and m.question=r.input->>'question' and m.finding=r.input->>'finding'
    and m.as_of=(r.input->>'as_of')::date and m.passage->>'source_type'='synthetic_statute'
    and jsonb_build_array(m.passage)=public.research_run_sources(r.input,catalog)
    and public.research_checkpoint(r,jsonb_build_array(m.passage))=r.checkpoint;
$$;
revoke all on function public.research_filing_payload(public.agent_runs,jsonb) from public,anon,authenticated;

create or replace function public.filing_checkpoint(r public.agent_runs, f public.agent_filings)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_array('approve-filing@1',r.id,r.actor_id,r.project_id,r.org_id,
    r.memo_id,r.checkpoint,f.call_key,f.digest,extract(epoch from f.expires_at))::text,'UTF8')),'hex');
$$;
revoke all on function public.filing_checkpoint(public.agent_runs,public.agent_filings) from public,anon,authenticated;

create or replace function public.research_filing(
  p_project uuid, p_actor uuid, p_run uuid, p_catalog jsonb, p_action text, p_checkpoint text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.agent_runs%rowtype;
  f public.agent_filings%rowtype;
  current_payload text;
  event_name text;
begin
  -- Reuse the actor, workspace, policy and editor checks and keep the run locked.
  perform public.research_run(p_project,p_actor,'read',p_run,'{}',p_catalog);
  select * into strict r from public.agent_runs where id=p_run and status='completed';
  select * into f from public.agent_filings where run_id=p_run for update;
  current_payload := public.research_filing_payload(r,p_catalog);
  if f.run_id is null and p_action='read' then
    return jsonb_build_object('state',case when current_payload is null then 'unavailable' else 'available' end);
  end if;
  if p_action='prepare' then
    if current_payload is null then raise exception 'invalid_memo'; end if;
    if f.run_id is null then
      f.run_id := r.id;
      f.call_key := r.id::text || ':file:1';
      f.payload := current_payload;
      f.digest := encode(sha256(convert_to(f.payload,'UTF8')),'hex');
      f.events := '[]';
    elsif f.payload is distinct from current_payload or f.stop_requested or f.receipt is not null
      or f.state not in ('review','expired') then raise exception 'invalid_filing'; end if;
    if f.state is distinct from 'review' or f.expires_at <= clock_timestamp() then
      f.expires_at := clock_timestamp()+interval '15 minutes';
      f.checkpoint := public.filing_checkpoint(r,f);
      f.state := 'review';
      f.approved_by := null;
      f.job_id := null;
      event_name := 'prepared';
    end if;
  elsif f.run_id is null then raise no_data_found;
  elsif p_action='read' then null;
  elsif p_checkpoint is distinct from f.checkpoint then raise exception 'stale_filing';
  elsif p_action='approve' then
    if f.state='review' then
      if f.expires_at <= clock_timestamp() or f.payload is distinct from current_payload
        or f.checkpoint is distinct from public.filing_checkpoint(r,f) then raise exception 'stale_filing'; end if;
      f.approved_by := p_actor;
      f.lookup_only := false;
      f.state := 'queued';
      event_name := 'approved';
    elsif f.state not in ('queued','dispatching','recorded','completed') or f.stop_requested then
      raise exception 'invalid_decision';
    end if;
  elsif p_action='reconcile' and f.state='partial' then
    f.lookup_only := true;
    f.state := 'queued';
    event_name := 'lookup_requested';
  elsif p_action='cancel' and f.state in ('review','queued','dispatching','partial','cancelled') then
    if not f.stop_requested then
      f.stop_requested := true;
      if f.state='review' or (f.state='queued' and not f.lookup_only) then f.state := 'cancelled'; end if;
      event_name := 'stop_requested';
    end if;
  else raise exception 'invalid_decision';
  end if;
  if event_name is not null then
    if event_name in ('approved','lookup_requested') then
      f.job_id := gen_random_uuid();
      insert into public.db_jobs(id,kind,payload,max_attempts)
        values(f.job_id,'research.file',jsonb_build_object('projectId',p_project),3);
    end if;
    f.events := f.events || jsonb_build_array(jsonb_build_object('event',event_name,'at',clock_timestamp(),
      'actor',p_actor,'checkpoint',f.checkpoint,'expires_at',f.expires_at));
    insert into public.agent_filings(run_id,call_key,payload,digest,checkpoint,expires_at,approved_by,state,
        stop_requested,lookup_only,job_id,events)
      values(f.run_id,f.call_key,f.payload,f.digest,f.checkpoint,f.expires_at,f.approved_by,f.state,
        coalesce(f.stop_requested,false),coalesce(f.lookup_only,false),f.job_id,f.events)
      on conflict(run_id) do update set checkpoint=excluded.checkpoint,expires_at=excluded.expires_at,
        approved_by=excluded.approved_by,state=excluded.state,stop_requested=excluded.stop_requested,
        lookup_only=excluded.lookup_only,job_id=excluded.job_id,events=excluded.events;
  end if;
  return jsonb_build_object('state',case when f.state='review' and f.expires_at<=clock_timestamp() then 'expired' else f.state end,
    'checkpoint',f.checkpoint,'expires_at',f.expires_at,'receipt',f.receipt,'stop_requested',coalesce(f.stop_requested,false),
    'payload',case when f.payload=current_payload then f.payload::jsonb end,'digest',f.digest,'events',f.events);
end;
$$;
revoke all on function public.research_filing(uuid,uuid,uuid,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.research_filing(uuid,uuid,uuid,jsonb,text,text) to service_role;

-- Each RPC owns one transaction. Reconciliation uses only the key and digest,
-- even after revocation. Only a current, authorized dispatch can release bytes.
create or replace function public.research_filing_step(
  p_job uuid, p_attempt integer, p_claimed_at timestamptz, p_project uuid, p_catalog jsonb,
  p_phase text, p_receipt uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.db_jobs%rowtype;
  r public.agent_runs%rowtype;
  f public.agent_filings%rowtype;
  project public.projects%rowtype;
  event_name text;
  result jsonb;
begin
  select * into j from public.db_jobs where id=p_job and kind='research.file' and status='running'
    and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return null; end if;
  select a.* into r from public.agent_runs a join public.agent_filings b on a.id=b.run_id
    where b.job_id=j.id for update of a;
  if not found or r.project_id is distinct from p_project then return null; end if;
  select * into f from public.agent_filings where run_id=r.id and job_id=j.id for update;
  if not found or f.state not in ('queued','dispatching','recorded') then return null; end if;
  select * into project from public.projects where id=r.project_id for share;
  if j.claimed_at <= clock_timestamp()-interval '600 seconds' then raise exception 'expired_claim'; end if;
  result := jsonb_build_object('key',f.call_key,'digest',f.digest,'receipt',f.receipt);
  if p_phase='inspect' then return result;
  elsif p_phase='complete' and f.receipt is not null then
    f.state := 'completed';
    event_name := 'completed';
  elsif f.receipt is not null then return null;
  elsif p_phase='record' and p_receipt is not null then
    f.receipt := p_receipt;
    f.state := 'recorded';
    event_name := 'receipt';
  elsif p_phase='pause' then
    f.state := 'partial';
    event_name := 'unknown_outcome';
  elsif p_phase in ('intent','dispatch') then
    if p_phase='dispatch' and f.state<>'dispatching' then return null; end if;
    if f.stop_requested then f.state := 'cancelled';
    elsif f.lookup_only or f.expires_at<=clock_timestamp() then f.state := 'expired';
    elsif f.approved_by is distinct from r.actor_id or project.org_id is distinct from r.org_id
      or coalesce(public.project_access_role(project.id,project.user_id,project.org_id,r.actor_id::text,
        (select email from auth.users where id=r.actor_id)),'') not in ('owner','editor')
      or f.payload is distinct from public.research_filing_payload(r,p_catalog)
      or f.digest is distinct from encode(sha256(convert_to(f.payload,'UTF8')),'hex')
      or f.checkpoint is distinct from public.filing_checkpoint(r,f) then
      f.state := 'blocked';
    elsif p_phase='dispatch' then return result || jsonb_build_object('payload',f.payload);
    else
      f.state := 'dispatching';
      result := result || jsonb_build_object('payload',f.payload);
    end if;
    event_name := f.state;
  else raise exception 'invalid_filing_step';
  end if;
  update public.agent_filings set state=f.state,receipt=f.receipt,
    events=events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event',event_name,'attempt',p_attempt))
    where run_id=r.id;
  return case when f.state='dispatching' then result else null end;
end;
$$;
revoke all on function public.research_filing_step(uuid,integer,timestamptz,uuid,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.research_filing_step(uuid,integer,timestamptz,uuid,jsonb,text,uuid) to service_role;

create or replace function public.failed_filing_job() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.agent_filings set state='partial',
    events=events || jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event','worker_failed'))
    where job_id=new.id and state in ('queued','dispatching','recorded');
  return new;
end;
$$;
revoke all on function public.failed_filing_job() from public,anon,authenticated;
drop trigger if exists failed_filing_job on public.db_jobs;
create trigger failed_filing_job after update of status on public.db_jobs
  for each row when (new.kind='research.file' and new.status='failed')
  execute function public.failed_filing_job();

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

-- An organization's administrators can withdraw agents it does not want used.
-- No row means every agent is available. Rows are never updated or deleted.
create table if not exists public.agent_policies (
  org_id uuid not null references public.organizations(id) on delete cascade,
  revision integer not null check (revision>0),
  withdrawn text[] not null check (array_position(withdrawn,null) is null and withdrawn <@ array['notice-report@1','work-product-drafting@1',
    'findings-drafting@1','terms-critic@1','completeness-critic@1','notice-change@1']),
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default clock_timestamp(),
  primary key (org_id,revision)
);
alter table public.agent_policies enable row level security;
revoke all on public.agent_policies from public,anon,authenticated,service_role;

-- The skill, specialists and optional tools a Contract Review uses. Older handoffs have no critic.
create or replace function public.notice_requirements(p_team jsonb)
returns text[] language sql immutable set search_path='' as $$
  select array_remove(array['notice-report@1',coalesce(p_team->>'drafting','work-product-drafting@1'),
    p_team->>'critic',p_team->>'comparison'],null);
$$;
revoke all on function public.notice_requirements(jsonb) from public,anon,authenticated,service_role;

-- Pass p_lock before protected work. The caller's transaction then finishes before
-- a withdrawal, or sees it. Personal workspaces have no administrator or policy.
create or replace function public.agent_withdrawn(p_org uuid,p_needed text[],p_lock boolean)
returns text[] language plpgsql security invoker set search_path='' as $$
begin
  if p_org is null then return '{}'; end if;
  if p_lock then perform 1 from public.organizations where id=p_org for share; end if;
  return array(select needed from unnest(p_needed) needed where needed=any(coalesce(
    (select withdrawn from public.agent_policies where org_id=p_org order by revision desc limit 1),'{}')));
end;
$$;
revoke all on function public.agent_withdrawn(uuid,text[],boolean) from public,anon,authenticated,service_role;

create or replace function public.require_agents(p_org uuid,p_needed text[])
returns void language plpgsql security invoker set search_path='' as $$
begin
  if cardinality(public.agent_withdrawn(p_org,p_needed,true))>0 then
    raise exception 'agent_withdrawn' using errcode='NW403';
  end if;
end;
$$;
revoke all on function public.require_agents(uuid,text[]) from public,anon,authenticated,service_role;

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
  elsif cardinality(public.agent_withdrawn(r.org_id,public.notice_requirements(r.input->'handoff'),true))>0 then
    -- Checked on load and again before the report is stored, so a withdrawal stops queued and running work.
    r.status := 'partial';
    outcome := 'agent_withdrawn';
  elsif public.notice_run_suspended(r.id,true) then
    r.status := 'partial';
    outcome := 'version_suspended';
  elsif public.notice_release_withdrawn(r.id) then
    r.status := 'partial';
    outcome := 'release_withdrawn';
  elsif p_report is null then
    return jsonb_build_object('id',r.id,'product_id',r.input->'product_id','version_id',r.input->'version_id',
      'finding',r.input->'finding','handoff',r.input->'handoff','goal',r.input->'goal');
  elsif r.input#>>'{handoff,critic}' is not null and p_report->>'verdict' in ('unsupported_claim','missing_schedule') then
    if p_report->>'request_id' is distinct from r.id::text then raise exception 'invalid_report'; end if;
    r.status := 'failed';
    outcome := p_report->>'verdict';
  else
    if r.input#>>'{handoff,critic}' is not null then
      if p_report->>'verdict' is distinct from 'passed'
          or p_report->>'critic' is distinct from r.input#>>'{handoff,critic}'
          or (p_report->>'critic'='completeness-critic@1' and r.input#>>'{finding,missing_schedule}' is not null)
          or j.attempts<>1 or r.revision>(r.input#>>'{handoff,max_passes}')::integer then
        raise exception 'invalid_critique';
      end if;
      p_report := p_report->'draft';
      r.events := r.events || jsonb_build_array(jsonb_build_object('event','critique_passed',
        'attempt',p_attempt,'revision',r.revision,'at',clock_timestamp()));
    end if;
    if p_report->>'request_id' is distinct from r.id::text then raise exception 'invalid_report'; end if;
    r.prepared_report := p_report;
    r.review_until := clock_timestamp()+interval '30 minutes';
    r.checkpoint := public.notice_run_checkpoint(r);
    r.status := 'review';
    outcome := 'prepared';
  end if;
  update public.agent_runs set status=r.status,prepared_report=r.prepared_report,
    review_until=r.review_until,checkpoint=r.checkpoint,events=r.events || jsonb_build_array(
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
  handoff jsonb;
  team jsonb := p_data->'team';
  fingerprint text;
  event_name text;
  current_scope boolean;
  expired boolean;
  saved jsonb;
  withdrawn text[];
  suspended boolean;
  visible boolean;
  definition_v1 constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
begin
  if p_action not in ('start','delegate','list') then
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
  if p_action in ('start','delegate') then
    scope := jsonb_build_object('product_id',p_product,'version_id',p_version,'snapshot',p_data->'snapshot',
      'finding',p_data->'finding');
    if p_action='delegate' then
      if p_data->>'goal' is distinct from 'check_notice_ceiling' then raise exception 'unsupported_goal'; end if;
      handoff := jsonb_build_object('coordinator','master@1','evidence','evidence-review@1',
        'review',definition_v1->'agent','drafting','work-product-drafting@1','skill',definition_v1->'skill');
      -- These assignments become part of the request fingerprint and approval checkpoint.
      if team is not null then
        if jsonb_typeof(team) is distinct from 'object'
            or team->>'drafting' is null or team->>'drafting' not in ('work-product-drafting@1','findings-drafting@1')
            or team->>'critic' is null or team->>'critic' not in ('terms-critic@1','completeness-critic@1')
            or jsonb_typeof(team->'max_passes') is distinct from 'number'
            or team->>'max_passes' !~ '^[1-5]$'
            or (team ? 'comparison' and team->>'comparison' is distinct from 'notice-change@1')
            or team - array['drafting','critic','max_passes','comparison'] <> '{}'::jsonb then
          raise exception 'invalid_team';
        end if;
        handoff := handoff || team;
      end if;
      scope := scope || jsonb_build_object('goal',p_data->'goal','output','private_report','handoff',handoff);
    end if;
    fingerprint := encode(sha256(convert_to(scope::text,'UTF8')),'hex');
    insert into public.agent_runs(actor_id,project_id,org_id,request_id,definition,input,original_digest,status,job_id)
      values(p_actor,p_project,project.org_id,(p_data->>'request_id')::uuid,definition_v1,scope,fingerprint,'queued',gen_random_uuid())
      on conflict(actor_id,project_id,request_id) do nothing returning * into r;
    if found then
      -- Replaying a confirmed request returns the existing run. Only new work needs permission.
      perform public.require_agents(project.org_id,public.notice_requirements(handoff));
      event_name := case when handoff is null then 'confirmed' else 'delegated' end;
    else
      select * into strict r from public.agent_runs where actor_id=p_actor and project_id=p_project
        and request_id=(p_data->>'request_id')::uuid and org_id is not distinct from project.org_id;
      if r.definition<>definition_v1 or r.original_digest<>fingerprint then raise exception 'request_conflict'; end if;
    end if;
  end if;

  current_scope := public.notice_run_evidence_current(r);
  if p_action='retry' or (p_action='save' and r.status='review') then
    -- Leave the run unchanged. Restoring the agent inside the review window restores the decision.
    perform public.require_agents(project.org_id,public.notice_requirements(r.input->'handoff'));
    if public.notice_run_suspended(r.id,true) or public.notice_release_withdrawn(r.id) then raise exception 'version_unavailable' using errcode='NW423'; end if;
  end if;
  if p_action in ('start','delegate') and not current_scope then raise exception 'scope_changed';
  elsif p_action in ('read','start','delegate') then null;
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
  elsif p_action='retry' and current_scope and
    r.revision<coalesce((r.input#>>'{handoff,max_passes}')::integer,5) and
    (r.events -> -1 ->> 'event') not in ('unsupported_claim','missing_schedule') and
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
      -- A configured pass consumes one job claim. Only the reviewer may spend another pass.
      insert into public.db_jobs(id,kind,max_attempts) values(r.job_id,'contract.notice',
        case when r.input#>>'{handoff,critic}' is not null then 1 else 3 end);
    end if;
  end if;
  expired := coalesce(r.status='review' and r.review_until<=clock_timestamp(),false);
  withdrawn := public.agent_withdrawn(project.org_id,public.notice_requirements(r.input->'handoff'),false);
  -- Withhold a prepared report on the same terms as changed evidence.
  suspended := public.notice_run_suspended(r.id,false);
  visible := current_scope and not expired and cardinality(withdrawn)=0 and not suspended
    and not public.notice_release_withdrawn(r.id);
  return jsonb_build_object('id',r.id,'created_at',r.created_at,'status',r.status,
    'revision',r.revision,'events',r.events,'handoff',r.input->'handoff','report_id',r.report_id,'current_scope',current_scope,
    'expired',expired,'withdrawn',to_jsonb(withdrawn),'suspended',suspended,
    'release_withdrawn',public.notice_release_withdrawn(r.id),
    'reviewer_instructions',case when visible and r.status='review' then
      (select v.workflow->>'instructions' from public.notice_agent_launches l
       join public.agent_preset_copies c on c.source_run=l.source_run
       join public.agent_presets v on v.id=c.preset_id where l.run_id=r.id) end,
    'review_until',r.review_until,'checkpoint',case when visible then r.checkpoint end,
    'finding',case when visible and r.status='review' then r.input->'finding' end,
    'report',case when visible and r.status='review' then r.prepared_report->>'body' end);
end;
$$;
revoke all on function public.contract_notice_run(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.contract_notice_run(uuid,uuid,uuid,uuid,uuid,text,jsonb) to service_role;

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

-- Migration date: 2026-12-21
-- A private setup references an existing run. Never duplicate the report,
-- document text, credentials or editor grants in the configuration.
create table if not exists public.notice_agents (
  source_run uuid primary key references public.agent_runs(id) on delete cascade,
  revision integer not null check (revision > 0),
  task text not null check (length(task) between 3 and 140),
  minimum_days integer not null check (minimum_days between 0 and 999),
  state text not null check (state in ('draft','tested','active','failed')),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.notice_agents enable row level security;
revoke all on public.notice_agents from public,anon,authenticated,service_role;

-- Retain the identity of the exact setup revision used for each private report.
create table if not exists public.notice_agent_launches (
  run_id uuid primary key references public.agent_runs(id) on delete cascade,
  source_run uuid not null references public.notice_agents(source_run) on delete cascade,
  revision integer not null,
  minimum_days integer not null,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.notice_agent_launches enable row level security;
revoke all on public.notice_agent_launches from public,anon,authenticated,service_role;

create or replace function public.private_notice_agents(p_project uuid,p_actor uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  matter public.projects%rowtype;
  original public.agent_runs%rowtype;
  setup public.notice_agents%rowtype;
  action text := p_data->>'action';
  source uuid := (p_data->>'source_run')::uuid;
  expected integer := (p_data->>'revision')::integer;
  result jsonb;
  finding jsonb;
  procedure_config jsonb;
  blocked boolean;
  excess integer;
  started uuid;
  contract constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
begin
  select * into strict matter from public.projects where id=p_project for share;
  if coalesce(public.project_access_role(p_project,matter.user_id,matter.org_id,p_actor::text,
    (select email from auth.users where id=p_actor)), '') not in ('owner','editor') then raise no_data_found; end if;
  if action='list' then
    return (select coalesce(jsonb_agg(row_data order by created_at desc),'[]'::jsonb)
      from (select r.id as source_run,r.created_at,
          case when r.status='review' then r.review_until end as private_until,a.revision,a.task,a.minimum_days,a.state,v.workflow,v.revision as preset_revision,
          case when (select f.state from public.agent_releases f where f.id=v.release_id)='withdrawn' then 'withdrawn'
            when v.retired_at is not null then 'retired' when v.suspended_at is not null then 'suspended' end as version_state,
          r.input->>'product_id' as product_id,r.input->>'version_id' as version_id
        from public.agent_runs r left join public.notice_agents a on a.source_run=r.id
        left join public.agent_preset_copies c on c.source_run=a.source_run
        left join public.agent_presets v on v.id=c.preset_id
        where r.project_id=p_project and r.actor_id=p_actor and r.org_id is not distinct from matter.org_id
          and r.definition=contract and (r.status='completed' or
            (r.status='review' and r.review_until>statement_timestamp() and c.source_run is not null))
          and not exists(select 1 from public.notice_agent_launches l where l.run_id=r.id)
        order by (a.source_run is not null) desc,r.created_at desc limit 50) row_data);
  end if;

  select * into strict original from public.agent_runs r where r.id=source and r.actor_id=p_actor
    and r.project_id=p_project and r.org_id is not distinct from matter.org_id and r.definition=contract
    and r.status in ('completed','review') and not exists(select 1 from public.notice_agent_launches l where l.run_id=r.id)
    for update;
  select * into setup from public.notice_agents where source_run=source for update;
  if expected is distinct from coalesce(setup.revision,0) then raise exception 'stale_setup'; end if;
  -- A private source can only enter through an explicit library copy with a
  -- checkpoint from the actor's full review. Listing never grants that right.
  if original.status='review' then
    if original.review_until is null or original.review_until<=clock_timestamp()
      or original.prepared_report is null or original.checkpoint is null
      or original.checkpoint is distinct from public.notice_run_checkpoint(original)
      then raise exception 'stale_review'; end if;
    if setup.source_run is null then
      if action<>'copy' or original.checkpoint is distinct from p_data->>'private_checkpoint'
        then raise exception 'review_required'; end if;
    elsif not exists(select 1 from public.agent_preset_copies where source_run=source) then
      raise no_data_found;
    end if;
  elsif p_data->>'private_checkpoint' is not null then
    raise exception 'review_changed';
  end if;
  if action='copy' and (expected is distinct from 0 or not public.notice_run_evidence_current(original))
    then raise exception 'stale_source'; end if;
  select v.workflow into procedure_config from public.agent_preset_copies c
    join public.agent_presets v on v.id=c.preset_id where c.source_run=source;
  -- A copy carries its preset's team, so agent_library checks that one.
  if action in ('save','test','enable','run') then
    perform public.require_agents(matter.org_id,
      public.notice_requirements(coalesce(procedure_config->'team',original.input->'handoff')));
    perform 1 from public.agent_presets v join public.agent_preset_copies c on c.preset_id=v.id
      where c.source_run=source for share of v;
    if exists(select 1 from public.agent_presets v join public.agent_preset_copies c on c.preset_id=v.id
      left join public.agent_releases f on f.id=v.release_id
      where c.source_run=source and (v.suspended_at is not null or v.retired_at is not null or f.state='withdrawn')) then
      raise exception 'version_unavailable' using errcode='NW423';
    end if;
  end if;
  if action in ('save','copy') then
    insert into public.notice_agents(source_run,revision,task,minimum_days,state)
      values(source,expected+1,p_data->>'task',(p_data->>'minimum_days')::integer,'draft')
      on conflict(source_run) do update set revision=excluded.revision,task=excluded.task,
        minimum_days=excluded.minimum_days,state='draft',updated_at=clock_timestamp()
      returning * into setup;
    return to_jsonb(setup);
  end if;
  if setup.source_run is null then raise no_data_found; end if;
  if action='disable' then
    update public.notice_agents set state='draft',revision=revision+1,updated_at=clock_timestamp()
      where source_run=source returning * into setup;
    return to_jsonb(setup);
  end if;
  if not public.notice_run_evidence_current(original) then raise exception 'evidence_changed'; end if;
  finding := original.input->'finding';
  excess := greatest(0,(finding->'amendment'->>'days')::integer-(finding->'rule'->>'ceiling_days')::integer);
  if excess is distinct from (finding->>'excess_days')::integer then raise exception 'inconsistent_evidence'; end if;
  blocked := coalesce(procedure_config#>>'{team,critic}',original.input#>>'{handoff,critic}','')='completeness-critic@1'
             and finding->>'missing_schedule' is not null;
  if action='test' and setup.state<>'active' then
    update public.notice_agents set state=case when not blocked and excess>=minimum_days then 'tested' else 'failed' end,
      updated_at=clock_timestamp() where source_run=source returning * into setup;
    return to_jsonb(setup)||jsonb_build_object('sample',finding);
  end if;
  if blocked or excess<setup.minimum_days then raise exception 'condition_failed'; end if;
  if action='enable' and setup.state='tested' then
    update public.notice_agents set state='active',updated_at=clock_timestamp() where source_run=source returning * into setup;
    return to_jsonb(setup);
  end if;
  if action='run' and setup.state='active' then
    perform pg_advisory_xact_lock(hashtextextended((p_data->>'request_id'),19));
    if exists(select 1 from public.agent_runs r where r.actor_id=p_actor and r.project_id=p_project
      and r.request_id=(p_data->>'request_id')::uuid and not exists(
        select 1 from public.notice_agent_launches l where l.run_id=r.id
          and l.source_run=source and l.revision=expected)) then raise exception 'request_conflict'; end if;
    result := public.contract_notice_run(p_project,p_actor,(original.input->>'product_id')::uuid,
      (original.input->>'version_id')::uuid,null,'delegate',jsonb_build_object(
        'request_id',p_data->>'request_id','goal','check_notice_ceiling','finding',finding,'snapshot',original.input->'snapshot')
        || case when procedure_config is not null then jsonb_build_object('team',procedure_config->'team')
           when original.input#>>'{handoff,critic}' is null then '{}'::jsonb
           else jsonb_build_object('team',jsonb_build_object(
             'drafting',original.input#>'{handoff,drafting}','critic',original.input#>'{handoff,critic}',
             'max_passes',original.input#>'{handoff,max_passes}')) end);
    started := (result->>'id')::uuid;
    if not exists(select 1 from public.notice_agent_launches l where l.run_id=started
      and l.source_run=source and l.revision=expected) then
      if result->>'status' is distinct from 'queued' or jsonb_array_length(result->'events')<>1 then
        raise exception 'request_conflict';
      end if;
      insert into public.notice_agent_launches(run_id,source_run,revision,minimum_days)
        values(started,source,expected,setup.minimum_days);
    end if;
    return to_jsonb(setup)||jsonb_build_object('run_id',started);
  end if;
  raise exception 'invalid_transition';
end;
$$;
revoke all on function public.private_notice_agents(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.private_notice_agents(uuid,uuid,jsonb) to service_role;

-- Migration date: 2026-12-22
-- A personal installation is unique within its origin workspace. No document,
-- role, provider secret or execution permission travels with a definition.
create table if not exists public.agent_installations (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  builder_draft jsonb,
  resource text not null check (resource in ('contract-notice@1','research-ai@1')),
  installed_at timestamptz not null default clock_timestamp(),
  removed_at timestamptz,
  unique nulls not distinct (actor_id,org_id,resource)
);
create table if not exists public.agent_presets (
  workflow jsonb,
  id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.agent_installations(id) on delete cascade,
  name text not null check (length(name) between 3 and 80),
  minimum_days integer not null check (minimum_days between 0 and 999),
  revision integer not null check (revision>0),
  created_at timestamptz not null default clock_timestamp(),
  unique (installation_id,revision)
);
create table if not exists public.agent_preset_copies (
  source_run uuid primary key references public.notice_agents(source_run) on delete cascade,
  preset_id uuid not null references public.agent_presets(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.agent_installations enable row level security;
alter table public.agent_presets enable row level security;
alter table public.agent_preset_copies enable row level security;
revoke all on public.agent_installations,public.agent_presets,public.agent_preset_copies
  from public,anon,authenticated,service_role;

-- Migration date: 2026-12-29
-- A suspended version stops new, queued and waiting work. A retired one only stops new work.
-- Retiring keeps the suspension, so stopped work cannot continue through retirement.
alter table public.agent_presets add column if not exists suspended_at timestamptz;
alter table public.agent_presets add column if not exists retired_at timestamptz;

-- One row per version change, with the sample test that allowed a release.
create table if not exists public.agent_version_events (
  id bigint generated always as identity primary key,
  installation_id uuid not null references public.agent_installations(id) on delete cascade,
  preset_id uuid not null references public.agent_presets(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  event text not null check (event in ('released','rolled_back','suspended','resumed','retired','cloned')),
  source_revision integer,
  reason text check (length(reason) between 3 and 200),
  test jsonb,
  policy_revision integer,
  at timestamptz not null default clock_timestamp()
);
create index if not exists agent_version_events_installation on public.agent_version_events(installation_id,id desc);
alter table public.agent_version_events enable row level security;
revoke all on public.agent_version_events from public,anon,authenticated,service_role;

-- Pass p_lock before protected work. The caller then finishes before a suspension, or sees it.
create or replace function public.notice_run_suspended(p_run uuid,p_lock boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare
  version uuid;
begin
  select c.preset_id into version from public.notice_agent_launches l
    join public.agent_preset_copies c on c.source_run=l.source_run where l.run_id=p_run;
  if version is null then return false; end if;
  if p_lock then perform 1 from public.agent_presets where id=version for share; end if;
  return exists(select 1 from public.agent_presets where id=version and suspended_at is not null);
end;
$$;
revoke all on function public.notice_run_suspended(uuid,boolean) from public,anon,authenticated,service_role;

-- Migration date: 2026-12-29
-- An editor's version shared with the firm. Each row is one submission and never changes its settings.
-- Private reviewer instructions, Matters and access are not part of it. Withdrawing the newest approved
-- release brings the one before it back to the listing.
create table if not exists public.agent_releases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  listing_id uuid not null,
  revision integer not null check (revision>0),
  source_preset uuid references public.agent_presets(id) on delete set null,
  name text not null check (length(name) between 3 and 80),
  summary text not null check (length(summary) between 10 and 300),
  minimum_days integer not null check (minimum_days between 0 and 999),
  team jsonb not null,
  state text not null default 'submitted' check (state in ('submitted','cancelled','rejected','approved','withdrawn')),
  submitted_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz not null default clock_timestamp(),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  reason text check (length(reason) between 3 and 200),
  unique (listing_id,revision)
);
create unique index if not exists agent_releases_open on public.agent_releases(listing_id) where state='submitted';
create unique index if not exists agent_releases_source on public.agent_releases(source_preset) where state in ('submitted','approved');
create index if not exists agent_releases_org on public.agent_releases(org_id,submitted_at desc);
alter table public.agent_releases enable row level security;
revoke all on public.agent_releases from public,anon,authenticated,service_role;
alter table public.agent_presets add column if not exists release_id uuid references public.agent_releases(id) on delete set null;
create index if not exists agent_presets_release on public.agent_presets(release_id) where release_id is not null;
alter table public.agent_version_events drop constraint if exists agent_version_events_event_check;
alter table public.agent_version_events add constraint agent_version_events_event_check
  check (event in ('released','rolled_back','suspended','resumed','retired','cloned','adopted'));

-- Callers hold a share lock on the organization first, so a withdrawal finishes before or after their work.
create or replace function public.notice_release_withdrawn(p_run uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.notice_agent_launches l
    join public.agent_preset_copies c on c.source_run=l.source_run
    join public.agent_presets v on v.id=c.preset_id
    join public.agent_releases f on f.id=v.release_id where l.run_id=p_run and f.state='withdrawn');
$$;
revoke all on function public.notice_release_withdrawn(uuid) from public,anon,authenticated,service_role;

-- Migration date: 2026-12-29
-- One rule for the Builder's sample test and for comparing versions.
create or replace function public.notice_sample_result(p_minimum integer,p_team jsonb,p_sample jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('excess',excess,
    'delta',case when p_team ? 'comparison' then (p_sample->>'amended')::integer - (p_sample->>'original')::integer end,
    'status',case
      when p_team->>'critic'='completeness-critic@1' and (p_sample->>'missing_schedule')::boolean then 'missing_schedule'
      when excess<p_minimum then 'below_minimum'
      else 'passed' end)
  from (select greatest(0,(p_sample->>'amended')::integer - (p_sample->>'ceiling')::integer) as excess) x;
$$;
revoke all on function public.notice_sample_result(integer,jsonb,jsonb) from public,anon,authenticated,service_role;

-- The same synthetic examples for every version. Change them only under a new set name.
create or replace function public.notice_examples()
returns jsonb language sql immutable set search_path='' as $$
  select '[{"id":"above","original":30,"amended":47,"ceiling":45,"missing_schedule":false},
    {"id":"one_above","original":30,"amended":46,"ceiling":45,"missing_schedule":false},
    {"id":"at_limit","original":30,"amended":45,"ceiling":45,"missing_schedule":false},
    {"id":"within","original":30,"amended":40,"ceiling":45,"missing_schedule":false},
    {"id":"shorter","original":90,"amended":60,"ceiling":45,"missing_schedule":false},
    {"id":"no_schedule","original":30,"amended":47,"ceiling":45,"missing_schedule":true}]'::jsonb;
$$;
revoke all on function public.notice_examples() from public,anon,authenticated,service_role;

-- A version never changes, so one row per version, example set and firm policy is enough.
create table if not exists public.agent_evaluations (
  preset_id uuid not null references public.agent_presets(id) on delete cascade,
  example_set text not null,
  policy_revision integer not null,
  results jsonb not null,
  elapsed_ms numeric(10,3) not null,
  at timestamptz not null default clock_timestamp(),
  primary key (preset_id,example_set,policy_revision)
);
alter table public.agent_evaluations enable row level security;
revoke all on public.agent_evaluations from public,anon,authenticated,service_role;

create or replace function public.agent_library(p_actor uuid,p_org uuid,p_memo uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := p_data->>'action';
  resource_key text := p_data->>'resource';
  installation public.agent_installations%rowtype;
  preset public.agent_presets%rowtype;
  active_revision integer;
  candidate jsonb := p_data->'input';
  trial jsonb := candidate->'sample';
  choices jsonb := candidate#>'{workflow,team}';
  outcome jsonb;
  policy_at integer;
  started timestamptz;
  source_id uuid;
  matter_id uuid;
  email_address text;
  memo_allowed boolean := false;
  overview jsonb;
  policy public.agent_policies%rowtype;
  release public.agent_releases%rowtype;
  next_policy text[];
  version_event text;
  source_revision integer;
  can_manage boolean := false;
  contract constant jsonb := '{"workflow":"contract-notice@1","agent":"contract-review@1",
    "skill":"notice-report@1","policy":"matter-draft@1","provider":null,"model":null,"tokens":0,"cost":0}';
  memo constant jsonb := '{"workflow":"research-ai@1","agent":"research@2","policy":"ontario-local@1","provider":"ollama","model":"qwen2.5:3b","max_output_tokens":112}';
begin
  select email into strict email_address from auth.users where id=p_actor;
  if op in ('policy','decide','withdraw_release') then
    -- Take the stronger lock first. Two administrators then wait in turn instead of deadlocking.
    perform 1 from public.organizations where id=p_org for no key update;
  end if;
  if p_org is not null then
    perform 1 from public.org_members m join public.organizations o on o.id=m.org_id
      where m.org_id=p_org and m.user_id=p_actor and o.deleted_at is null and o.kind<>'personal'
      for share of m,o;
    if not found then raise no_data_found; end if;
    select role in ('owner','admin') into can_manage from public.org_members where org_id=p_org and user_id=p_actor;
    if p_memo is not null then memo_allowed := public.routing_editor(p_memo,p_org,p_actor); end if;
  end if;
  if resource_key='research-ai@1' and not memo_allowed then raise no_data_found; end if;

  if op='policy' then
    if not can_manage then raise no_data_found; end if;
    select * into policy from public.agent_policies where org_id=p_org order by revision desc limit 1;
    if coalesce(policy.revision,0) is distinct from (p_data->>'policy_revision')::integer then raise exception 'stale_policy'; end if;
    next_policy := array(select distinct value from jsonb_array_elements_text(p_data->'withdrawn') order by value);
    -- Every change is a new row, so the table is also the history.
    if next_policy is distinct from coalesce(policy.withdrawn,'{}') then
      insert into public.agent_policies(org_id,revision,withdrawn,changed_by)
        values(p_org,coalesce(policy.revision,0)+1,next_policy,p_actor);
    end if;
  elsif op='install' then
    if resource_key='contract-notice@1' then perform public.require_agents(p_org,array['notice-report@1']); end if;
    insert into public.agent_installations as i(actor_id,org_id,resource) values(p_actor,p_org,resource_key)
    on conflict(actor_id,org_id,resource) do update
      set removed_at=null,installed_at=excluded.installed_at where i.removed_at is not null;
  elsif op='remove' then
    update public.agent_installations set removed_at=clock_timestamp()
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource=resource_key and removed_at is null;
  elsif op in ('suspend','resume','retire') then
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource='contract-notice@1' and removed_at is null for update;
    select * into strict preset from public.agent_presets
      where id=(p_data->>'preset_id')::uuid and installation_id=installation.id for update;
    -- An open draft never blocks these. Stopping a faulty version must always be possible.
    if preset.retired_at is not null or (op='suspend' and preset.suspended_at is not null)
      or (op='resume' and preset.suspended_at is null) then raise exception 'stale_version'; end if;
    if op='resume' then
      perform public.require_agents(p_org,case when preset.workflow is null then array['notice-report@1']
        else public.notice_requirements(preset.workflow->'team') end);
    end if;
    update public.agent_presets set
      suspended_at=case op when 'suspend' then clock_timestamp() when 'resume' then null else suspended_at end,
      retired_at=case when op='retire' then clock_timestamp() end where id=preset.id;
    version_event := case op when 'suspend' then 'suspended' when 'resume' then 'resumed' else 'retired' end;
  elsif op='submit' then
    if p_org is null then raise no_data_found; end if;
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id=p_org and resource='contract-notice@1' and removed_at is null for update;
    select * into strict preset from public.agent_presets
      where id=(p_data->>'preset_id')::uuid and installation_id=installation.id;
    if preset.suspended_at is not null or preset.retired_at is not null then
      raise exception 'version_unavailable' using errcode='NW423';
    end if;
    -- A colleague's setup is already shared. An early version without a team cannot be described.
    if preset.release_id is not null or preset.workflow is null then raise exception 'invalid_release'; end if;
    perform public.require_agents(p_org,public.notice_requirements(preset.workflow->'team'));
    insert into public.agent_releases(org_id,listing_id,revision,source_preset,name,summary,minimum_days,team,submitted_by)
      values(p_org,installation.id,coalesce((select max(f.revision) from public.agent_releases f where f.listing_id=installation.id),0)+1,
        preset.id,preset.name,p_data->>'summary',preset.minimum_days,preset.workflow->'team',p_actor);
  elsif op in ('decide','withdraw_release','cancel_release') then
    select * into strict release from public.agent_releases
      where id=(p_data->>'release_id')::uuid and org_id=p_org for update;
    -- The author may take back a submission. Only an administrator decides what the firm can use.
    if op='cancel_release' then
      if release.submitted_by is distinct from p_actor then raise no_data_found; end if;
    elsif not can_manage then raise no_data_found;
    end if;
    if release.state<>(case when op='withdraw_release' then 'approved' else 'submitted' end) then raise exception 'stale_release'; end if;
    if p_data->>'decision'='approve' then
      perform public.require_agents(p_org,public.notice_requirements(release.team));
    end if;
    update public.agent_releases set decided_by=p_actor,decided_at=clock_timestamp(),reason=p_data->>'reason',
      state=case when op='cancel_release' then 'cancelled' when op='withdraw_release' then 'withdrawn'
        when p_data->>'decision'='approve' then 'approved' else 'rejected' end where id=release.id;
  elsif op='evaluate' then
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource='contract-notice@1' and removed_at is null for update;
    select coalesce(max(revision),0) into policy_at from public.agent_policies where org_id=p_org;
    for source_id in select distinct value::uuid from jsonb_array_elements_text(p_data->'preset_ids') loop
      select * into strict preset from public.agent_presets where id=source_id and installation_id=installation.id;
      started := clock_timestamp();
      choices := coalesce(preset.workflow->'team','{}');
      -- A version with a withdrawn part cannot prepare anything, whatever the terms.
      select jsonb_agg(jsonb_build_object('id',e->>'id')||case
          when cardinality(public.agent_withdrawn(p_org,case when preset.workflow is null then array['notice-report@1']
            else public.notice_requirements(choices) end,false))>0 then '{"status":"withdrawn","excess":null,"delta":null}'
          else public.notice_sample_result(preset.minimum_days,choices,e) end order by n)
        into outcome from jsonb_array_elements(public.notice_examples()) with ordinality x(e,n);
      -- Versions compared together share one time.
      insert into public.agent_evaluations(preset_id,example_set,policy_revision,results,elapsed_ms,at)
        values(preset.id,'notice-examples@1',policy_at,outcome,extract(epoch from clock_timestamp()-started)*1000,now())
        on conflict(preset_id,example_set,policy_revision) do update set at=excluded.at;
    end loop;
    source_id := null;
  elsif op in ('draft','test','discard','save','restore','clone','copy','adopt') then
    select * into strict installation from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org
        and resource='contract-notice@1' and removed_at is null for update;
    select coalesce(max(revision),0) into active_revision from public.agent_presets
      where installation_id=installation.id;
    if active_revision is distinct from (p_data->>'revision')::integer then raise exception 'stale_preset'; end if;
    -- The installation lock serializes tests, edits, activation and restore.
    -- Issue a new ID on every edit or test. Only the stored tested input can become a version.
    if installation.builder_draft->>'id' is distinct from p_data->>'draft_id' then
      raise exception 'stale_draft';
    end if;
    if op in ('draft','test') then
      if jsonb_typeof(candidate) is distinct from 'object' or choices is null or trial is null
        or (candidate - array['name','minimum_days','sample','workflow']) <> '{}'::jsonb
        or ((candidate->'workflow') - array['instructions','team']) <> '{}'::jsonb
        or (choices - array['drafting','critic','max_passes','comparison']) <> '{}'::jsonb
        or (trial - array['original','amended','ceiling','missing_schedule']) <> '{}'::jsonb
        or coalesce(length(candidate->>'name'),0) not between 3 and 80
        or coalesce(length(candidate#>>'{workflow,instructions}'),501)>500
        or coalesce(candidate->>'minimum_days','') !~ '^[0-9]{1,3}$'
        or coalesce(choices->>'drafting','') not in ('findings-drafting@1','work-product-drafting@1')
        or coalesce(choices->>'critic','') not in ('terms-critic@1','completeness-critic@1')
        or coalesce(choices->>'max_passes','') !~ '^[1-5]$'
        or (choices ? 'comparison' and choices->>'comparison' is distinct from 'notice-change@1')
        or coalesce(trial->>'original','') !~ '^[1-9][0-9]{0,2}$'
        or coalesce(trial->>'amended','') !~ '^[1-9][0-9]{0,2}$'
        or coalesce(trial->>'ceiling','') !~ '^[1-9][0-9]{0,2}$'
        or jsonb_typeof(trial->'missing_schedule') is distinct from 'boolean' then
        raise exception 'invalid_builder_input';
      end if;
      -- A draft may keep a withdrawn choice so the editor can replace it. It cannot pass a test.
      if op='test' then
        perform public.require_agents(p_org,public.notice_requirements(choices));
        outcome := public.notice_sample_result((candidate->>'minimum_days')::integer,choices,trial);
      end if;
      update public.agent_installations set builder_draft=candidate ||
        jsonb_build_object('id',gen_random_uuid(),'result',outcome) where id=installation.id;
    elsif op in ('save','discard') then
      if installation.builder_draft is null then raise exception 'missing_draft'; end if;
      if op='save' then
        candidate := installation.builder_draft;
        perform public.require_agents(p_org,public.notice_requirements(candidate#>'{workflow,team}'));
        if candidate#>>'{result,status}' is distinct from 'passed' then raise exception 'test_required'; end if;
        insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow)
          values(installation.id,candidate->>'name',(candidate->>'minimum_days')::integer,active_revision+1,candidate->'workflow')
          returning * into preset;
        version_event := 'released';
        outcome := (candidate->'result')||jsonb_build_object('sample',candidate->'sample');
      end if;
      update public.agent_installations set builder_draft=null where id=installation.id;
    elsif op='adopt' then
      select f.* into strict release from public.agent_releases f
        where f.id=(p_data->>'release_id')::uuid and f.org_id=p_org and f.listing_id<>installation.id;
      -- Only the newest approved release is offered.
      if release.id is distinct from (select f.id from public.agent_releases f
        where f.listing_id=release.listing_id and f.state='approved' order by f.revision desc limit 1) then raise exception 'stale_release'; end if;
      perform public.require_agents(p_org,public.notice_requirements(release.team));
      insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow,release_id)
        values(installation.id,release.name,release.minimum_days,active_revision+1,
          jsonb_build_object('instructions','','team',release.team),release.id) returning * into preset;
      source_revision := release.revision;
      version_event := 'adopted';
    else
      select * into strict preset from public.agent_presets
        where id=(p_data->>'preset_id')::uuid and installation_id=installation.id;
      -- Resume a suspended version instead, so its history shows who lifted the stop.
      if op in ('restore','copy') and preset.suspended_at is not null
        or op='copy' and preset.retired_at is not null
        or exists(select 1 from public.agent_releases f where f.id=preset.release_id and f.state='withdrawn') then
        raise exception 'version_unavailable' using errcode='NW423';
      end if;
      if op='clone' then
        -- Settings only. The new draft needs its own test and carries no Matter, grant or approval.
        update public.agent_installations set builder_draft=jsonb_build_object('id',gen_random_uuid(),
          'name',left('Copy of '||preset.name,80),'minimum_days',preset.minimum_days,'result',null,
          'workflow',coalesce(preset.workflow,'{"instructions":"","team":{"drafting":"work-product-drafting@1","critic":"terms-critic@1","max_passes":3}}'),
          'sample','{"original":30,"amended":47,"ceiling":45,"missing_schedule":false}'::jsonb) where id=installation.id;
        version_event := 'cloned';
      elsif op='restore' then
        perform public.require_agents(p_org,case when preset.workflow is null then array['notice-report@1']
          else public.notice_requirements(preset.workflow->'team') end);
        insert into public.agent_presets(installation_id,name,minimum_days,revision,workflow,release_id)
          values(installation.id,preset.name,preset.minimum_days,active_revision+1,preset.workflow,preset.release_id)
          returning id into source_id;
        source_revision := preset.revision;
        preset.id := source_id;
        version_event := 'rolled_back';
      else
        if preset.revision<>active_revision then raise exception 'stale_preset'; end if;
        source_id := (p_data->>'source_run')::uuid;
        select project_id,coalesce(preset.workflow->'team',input->'handoff') into strict matter_id,choices
          from public.agent_runs where id=source_id
          and actor_id=p_actor and org_id is not distinct from p_org and definition=contract;
        perform public.require_agents(p_org,public.notice_requirements(choices));
        -- Recheck the actor, edit rights, review state and evidence. Revision zero
        -- refuses to overwrite an existing setup. The new draft needs a real test.
        perform public.private_notice_agents(matter_id,p_actor,jsonb_build_object(
          'action','copy','source_run',source_id,'private_checkpoint',p_data->>'private_checkpoint',
          'revision',0,'task',preset.name,'minimum_days',preset.minimum_days));
        insert into public.agent_preset_copies(source_run,preset_id) values(source_id,preset.id);
      end if;
    end if;
  elsif op<>'list' then raise exception 'invalid_action';
  end if;
  if version_event is not null then
    insert into public.agent_version_events(installation_id,preset_id,actor_id,event,source_revision,reason,test,policy_revision)
      values(installation.id,preset.id,p_actor,version_event,source_revision,p_data->>'reason',outcome,
        coalesce((select max(l.revision) from public.agent_policies l where l.org_id=p_org),0));
  end if;

  -- Apply the same role and exact definition checks as matter_agent_runs.
  -- Select only navigation metadata, never excerpts, checkpoint tokens or prompts.
  with visible as (
    select r.id,r.project_id,p.name as matter,r.created_at,r.status,r.review_until,
      r.checkpoint is not null and r.status='review' and r.review_until>statement_timestamp() as pending,
      case when r.definition=contract then 'contract' else 'memo' end as agent,
      case when r.definition=contract then r.input->>'product_id' end as product_id,
      case when r.definition=contract then r.input->>'version_id' end as version_id
    from public.agent_runs r join public.projects p on p.id=r.project_id
    where r.actor_id=p_actor and r.org_id is not distinct from p_org and p.org_id is not distinct from p_org
      and (r.definition=contract or (memo_allowed and r.project_id=p_memo and r.definition=memo))
      and public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,email_address) in ('owner','editor')
  )
  select jsonb_build_object(
    'recent',array(select to_jsonb(v) from visible v order by created_at desc,id desc limit 10),
    'pending',array(select to_jsonb(v) from visible v where pending order by review_until,id limit 10),
    'pending_count',(select count(*) from visible where pending),
    'private_sources',array(select to_jsonb(v) from visible v where agent='contract' and pending
      and not exists(select 1 from public.notice_agents n where n.source_run=v.id)
      and not exists(select 1 from public.notice_agent_launches l where l.run_id=v.id)
      order by created_at desc,id desc limit 25),
    'sources',array(select to_jsonb(v) from visible v where agent='contract' and status='completed'
      and not exists(select 1 from public.notice_agents n where n.source_run=v.id)
      and not exists(select 1 from public.notice_agent_launches l where l.run_id=v.id)
      order by created_at desc,id desc limit 25)
  ) into overview;
  select * into policy from public.agent_policies where org_id=p_org order by revision desc limit 1;
  return overview || jsonb_build_object(
    'policy',jsonb_build_object('revision',coalesce(policy.revision,0),'withdrawn',to_jsonb(coalesce(policy.withdrawn,'{}')),
      'can_manage',can_manage,
      'history',case when can_manage then to_jsonb(array(select to_jsonb(h) from (
        select l.revision,l.withdrawn,l.changed_at,u.email as changed_by from public.agent_policies l
          left join auth.users u on u.id=l.changed_by where l.org_id=p_org order by l.revision desc limit 11) h)) end),
    'memo_project',case when memo_allowed then p_memo end,
    'installed',array(select resource from public.agent_installations
      where actor_id=p_actor and org_id is not distinct from p_org and removed_at is null
        and (resource='contract-notice@1' or memo_allowed) order by resource),
    'draft',(select builder_draft from public.agent_installations i where i.actor_id=p_actor
      and i.org_id is not distinct from p_org and i.resource='contract-notice@1' and i.removed_at is null),
    'versions',array(select jsonb_build_object('id',v.id,'name',v.name,'minimum_days',v.minimum_days,'revision',v.revision,'workflow',v.workflow,
        'created_at',v.created_at,'shared',v.release_id is not null,'state',case
          when (select f.state from public.agent_releases f where f.id=v.release_id)='withdrawn' then 'withdrawn'
          when v.retired_at is not null then 'retired'
          when v.suspended_at is not null then 'suspended' else 'released' end,
        'runs',(select jsonb_build_object('started',count(*),
            'prepared',count(*) filter (where r.events @> '[{"event":"prepared"}]'),
            'rejected',count(*) filter (where r.events @> '[{"event":"missing_schedule"}]' or r.events @> '[{"event":"unsupported_claim"}]'))
          from public.agent_preset_copies c join public.notice_agent_launches l on l.source_run=c.source_run
          join public.agent_runs r on r.id=l.run_id where c.preset_id=v.id and r.actor_id=p_actor))
      from public.agent_presets v join public.agent_installations i on i.id=v.installation_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null
        and i.resource='contract-notice@1' order by v.revision desc limit 20),
    'firm',case when p_org is not null then jsonb_build_object(
      'listings',array(select to_jsonb(x) from (
        select distinct on (f.listing_id) f.id,f.listing_id,f.revision,f.name,f.summary,f.minimum_days,f.team,f.decided_at,u.email as author,
          coalesce(f.submitted_by=p_actor,false) as mine,
          (select jsonb_build_object('version',v.revision,'release',g.revision) from public.agent_presets v
            join public.agent_releases g on g.id=v.release_id join public.agent_installations i on i.id=v.installation_id
            where g.listing_id=f.listing_id and i.actor_id=p_actor and i.org_id=p_org and i.removed_at is null
              and v.retired_at is null order by v.revision desc limit 1) as adopted
        from public.agent_releases f left join auth.users u on u.id=f.submitted_by
        where f.org_id=p_org and f.state='approved' order by f.listing_id,f.revision desc) x order by x.name,x.id),
      'mine',array(select to_jsonb(x) from (
        select f.id,f.revision,f.name,f.state,f.reason,f.submitted_at,f.decided_at,v.revision as version
        from public.agent_releases f left join public.agent_presets v on v.id=f.source_preset
        where f.org_id=p_org and f.submitted_by=p_actor order by f.submitted_at desc limit 10) x),
      'reviews',case when can_manage then to_jsonb(array(select to_jsonb(x) from (
        select f.id,f.revision,f.name,f.summary,f.minimum_days,f.team,f.state,f.reason,f.submitted_at,f.decided_at,
          a.email as author,d.email as decided_by
        from public.agent_releases f left join auth.users a on a.id=f.submitted_by left join auth.users d on d.id=f.decided_by
        where f.org_id=p_org and f.state<>'cancelled'
        order by f.state='submitted' desc,f.state='approved' desc,f.submitted_at desc limit 50) x)) end) end,
    'schedules_stopped',(select count(*) from public.notice_schedules n join public.agent_runs r on r.id=n.source_run
      where r.actor_id=p_actor and r.org_id is not distinct from p_org and n.paused<>'owner'),
    'evaluations',array(select to_jsonb(e) from (
      select v.id as preset_id,v.revision,l.example_set,l.results,l.elapsed_ms,l.at from public.agent_evaluations l
      join public.agent_presets v on v.id=l.preset_id join public.agent_installations i on i.id=v.installation_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null and l.example_set='notice-examples@1'
        and l.policy_revision=coalesce((select max(revision) from public.agent_policies where org_id=p_org),0)
      order by l.at desc,v.revision desc limit 20) e),
    'examples',public.notice_examples(),
    'version_events',array(select to_jsonb(e) from (
      select h.id,h.event,h.source_revision,h.reason,h.test,h.at,v.revision,u.email as actor
      from public.agent_version_events h join public.agent_presets v on v.id=h.preset_id
      join public.agent_installations i on i.id=h.installation_id left join auth.users u on u.id=h.actor_id
      where i.actor_id=p_actor and i.org_id is not distinct from p_org and i.removed_at is null
        and i.resource='contract-notice@1' order by h.id desc limit 20) e),
    'copied_to',matter_id
  );
end;
$$;
revoke all on function public.agent_library(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agent_library(uuid,uuid,uuid,jsonb) to service_role;

-- Migration date: 2026-12-29
-- A schedule starts an enabled Matter setup for its owner, through the same function as a manual start.
-- It holds a local time and a named zone, so the review keeps its clock time across daylight-saving changes.
create table if not exists public.notice_schedules (
  id uuid primary key default gen_random_uuid(),
  source_run uuid not null unique references public.notice_agents(source_run) on delete cascade,
  setup_revision integer not null,
  revision integer not null default 1,
  frequency text not null check (frequency in ('daily','weekdays','weekly','monthly')),
  local_time time not null,
  day integer,
  time_zone text not null,
  next_at timestamptz,
  -- Null while active. 'owner' when paused by hand, otherwise why the server stopped it.
  paused text,
  created_at timestamptz not null default clock_timestamp(),
  constraint notice_schedules_day_check check (case frequency when 'weekly' then day is not null and day between 1 and 7
    when 'monthly' then day is not null and day between 1 and 28 else day is null end),
  constraint notice_schedules_paused_check check ((paused is null)=(next_at is not null))
);
create index if not exists notice_schedules_due on public.notice_schedules(next_at) where next_at is not null;
alter table public.notice_schedules enable row level security;
revoke all on public.notice_schedules from public,anon,authenticated,service_role;

create table if not exists public.notice_schedule_events (
  id bigint generated always as identity primary key,
  schedule_id uuid not null references public.notice_schedules(id) on delete cascade,
  event text not null check (event in ('saved','paused','resumed','started','waiting','missed','failed','stopped')),
  -- The planned time. One outcome for each, whichever worker gets there.
  due_at timestamptz,
  reason text,
  run_id uuid references public.agent_runs(id) on delete set null,
  at timestamptz not null default clock_timestamp(),
  unique (schedule_id,due_at)
);
create index if not exists notice_schedule_events_run on public.notice_schedule_events(run_id) where run_id is not null;
alter table public.notice_schedule_events enable row level security;
revoke all on public.notice_schedule_events from public,anon,authenticated,service_role;

-- One candidate for each local date. A time the clocks skip moves forward by the gap, and a repeated
-- time counts once.
create or replace function public.next_notice_schedule(p_frequency text,p_time time,p_day integer,p_zone text,p_after timestamptz)
returns timestamptz language sql stable security invoker set search_path='' as $$
  select min(at) from (
    select (day+p_time) at time zone p_zone as at
    from (select (p_after at time zone p_zone)::date+n as day from generate_series(0,32) n) days
    where case p_frequency when 'daily' then true when 'weekdays' then extract(isodow from day)<6
      when 'weekly' then extract(isodow from day)=p_day when 'monthly' then extract(day from day)=p_day end
  ) candidates where at>p_after;
$$;
revoke all on function public.next_notice_schedule(text,time,integer,text,timestamptz) from public,anon,authenticated,service_role;

-- Handles one due schedule and reports whether there was one. Workers call it until it returns false.
create or replace function public.dispatch_notice_schedule()
returns boolean language plpgsql security definer set search_path='' as $$
declare
  s public.notice_schedules%rowtype;
  actor uuid;
  matter uuid;
  started uuid;
  outcome text := 'started';
  why text;
begin
  select * into s from public.notice_schedules where next_at<=clock_timestamp()
    order by next_at for update skip locked limit 1;
  if not found then return false; end if;
  select r.actor_id,r.project_id into strict actor,matter from public.agent_runs r where r.id=s.source_run;
  if s.next_at<clock_timestamp()-interval '1 hour' then
    -- Do not surprise anyone with late work after an outage. The next planned time still runs.
    outcome := 'missed';
  elsif exists(select 1 from public.notice_schedule_events e join public.agent_runs r on r.id=e.run_id
    where e.schedule_id=s.id and (r.status in ('queued','running') or (r.status='review' and r.review_until>clock_timestamp()))) then
    outcome := 'waiting';
  else
    begin
      started := (public.private_notice_agents(matter,actor,jsonb_build_object('action','run','source_run',s.source_run,
        'revision',s.setup_revision,'request_id',gen_random_uuid()))->>'run_id')::uuid;
    exception when others then
      -- Leave a busy or failing database to the next poll.
      if left(sqlstate,2) in ('08','40','53','55','57','58','XX') then raise; end if;
      outcome := 'stopped';
      why := case when sqlstate='P0002' then 'access'
        when sqlstate='NW403' then 'agent_withdrawn'
        when sqlstate='NW423' then 'version_unavailable'
        when sqlerrm in ('evidence_changed','scope_changed') then 'evidence_changed'
        when sqlerrm in ('stale_setup','invalid_transition','condition_failed') then 'setup_changed' end;
      -- Keep the schedule after a fault that is not about its setup, access or evidence.
      if why is null then outcome := 'failed'; end if;
    end;
  end if;
  insert into public.notice_schedule_events(schedule_id,event,due_at,reason,run_id) values(s.id,outcome,s.next_at,why,started);
  update public.notice_schedules set revision=case when why is null then revision else revision+1 end,paused=why,
    next_at=case when why is null then public.next_notice_schedule(frequency,local_time,day,time_zone,clock_timestamp()) end where id=s.id;
  return true;
end;
$$;
revoke all on function public.dispatch_notice_schedule() from public,anon,authenticated,service_role;
grant execute on function public.dispatch_notice_schedule() to service_role;

create or replace function public.notice_schedules(p_actor uuid,p_org uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := p_data->>'action';
  s public.notice_schedules%rowtype;
  source public.agent_runs%rowtype;
  setup public.notice_agents%rowtype;
  matter public.projects%rowtype;
  email_address text;
begin
  select email into strict email_address from auth.users where id=p_actor;
  if p_org is not null then
    perform 1 from public.org_members m join public.organizations o on o.id=m.org_id
      where m.org_id=p_org and m.user_id=p_actor and o.deleted_at is null and o.kind<>'personal' for share of m,o;
    if not found then raise no_data_found; end if;
  end if;
  if op in ('save','pause','resume','delete') then
    -- Take the schedule first, in the same order as the dispatcher.
    select * into s from public.notice_schedules where source_run=(p_data->>'source_run')::uuid for update;
    select * into strict source from public.agent_runs
      where id=(p_data->>'source_run')::uuid and actor_id=p_actor and org_id is not distinct from p_org;
    if coalesce(s.revision,0) is distinct from (p_data->>'revision')::integer then raise exception 'stale_schedule'; end if;
    if op='delete' then
      delete from public.notice_schedules where id=s.id;
    elsif op='pause' then
      if s.paused is not null then raise exception 'stale_schedule'; end if;
      update public.notice_schedules set paused='owner',next_at=null,revision=revision+1 where id=s.id;
      insert into public.notice_schedule_events(schedule_id,event) values(s.id,'paused');
    else
      -- Scheduling needs what a manual start needs. The dispatcher checks it again each time.
      select * into strict matter from public.projects where id=source.project_id for share;
      if coalesce(public.project_access_role(matter.id,matter.user_id,matter.org_id,p_actor::text,email_address),'') not in ('owner','editor')
        then raise no_data_found; end if;
      select * into setup from public.notice_agents where source_run=source.id for share;
      if setup.state is distinct from 'active' then raise exception 'setup_inactive'; end if;
      perform public.require_agents(p_org,public.notice_requirements(coalesce((select v.workflow->'team' from public.agent_preset_copies c
        join public.agent_presets v on v.id=c.preset_id where c.source_run=source.id),source.input->'handoff')));
      if exists(select 1 from public.agent_preset_copies c join public.agent_presets v on v.id=c.preset_id
        left join public.agent_releases f on f.id=v.release_id
        where c.source_run=source.id and (v.suspended_at is not null or v.retired_at is not null or f.state='withdrawn')) then
        raise exception 'version_unavailable' using errcode='NW423';
      end if;
      if not public.notice_run_evidence_current(source) then raise exception 'evidence_changed'; end if;
      if op='resume' then
        if s.paused is null then raise exception 'stale_schedule'; end if;
      else
        if not exists(select 1 from pg_catalog.pg_timezone_names where name=p_data->>'time_zone') then
          raise exception 'invalid_time_zone' using errcode='22023'; end if;
        if s.id is null and (select count(*) from public.notice_schedules n join public.agent_runs r on r.id=n.source_run
          where r.actor_id=p_actor)>=20 then raise exception 'schedule_limit'; end if;
        s.frequency := p_data->>'frequency';
        s.local_time := (p_data->>'time')::time;
        s.day := (p_data->>'day')::integer;
        s.time_zone := p_data->>'time_zone';
      end if;
      insert into public.notice_schedules as n(source_run,setup_revision,frequency,local_time,day,time_zone,next_at)
        values(source.id,setup.revision,s.frequency,s.local_time,s.day,s.time_zone,
          public.next_notice_schedule(s.frequency,s.local_time,s.day,s.time_zone,clock_timestamp()))
        on conflict(source_run) do update set setup_revision=excluded.setup_revision,frequency=excluded.frequency,
          local_time=excluded.local_time,day=excluded.day,time_zone=excluded.time_zone,next_at=excluded.next_at,
          paused=null,revision=n.revision+1
        returning * into s;
      insert into public.notice_schedule_events(schedule_id,event) values(s.id,case op when 'resume' then 'resumed' else 'saved' end);
    end if;
  end if;
  return jsonb_build_object(
    'schedules',array(select to_jsonb(x) from (
      select n.source_run,n.revision,n.frequency,to_char(n.local_time,'HH24:MI') as time,n.day,n.time_zone,n.next_at,n.paused,
        -- A Matter this person can no longer open keeps its name private.
        case when a.allowed then p.name end as matter,case when a.allowed then p.id end as project_id,case when a.allowed then g.task end as task,
        array(select to_jsonb(y) from (
          select e.id,e.event,e.due_at,e.reason,e.at,case when a.allowed and l.id is not null then jsonb_build_object('id',l.id,
            'product_id',l.input->>'product_id','version_id',l.input->>'version_id','status',l.status) end as run
          from public.notice_schedule_events e left join public.agent_runs l on l.id=e.run_id
          where e.schedule_id=n.id order by e.id desc limit 5) y) as events
      from public.notice_schedules n join public.notice_agents g on g.source_run=n.source_run
      join public.agent_runs r on r.id=n.source_run join public.projects p on p.id=r.project_id
      cross join lateral (select coalesce(public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,email_address),'')
        in ('owner','editor') as allowed) a
      where r.actor_id=p_actor and r.org_id is not distinct from p_org
      order by n.paused is null or n.paused='owner',n.next_at nulls last,n.created_at) x),
    'setups',array(select to_jsonb(x) from (
      select g.source_run,g.task,p.name as matter from public.notice_agents g
      join public.agent_runs r on r.id=g.source_run join public.projects p on p.id=r.project_id
      where r.actor_id=p_actor and r.org_id is not distinct from p_org and g.state='active'
        and not exists(select 1 from public.notice_schedules n where n.source_run=g.source_run)
        and public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,email_address) in ('owner','editor')
      order by g.updated_at desc limit 50) x));
end;
$$;
revoke all on function public.notice_schedules(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.notice_schedules(uuid,uuid,jsonb) to service_role;

-- Retrying an expired review must never reactivate an earlier passing test.
create or replace function public.invalidate_notice_setup()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.notice_agents set state='draft',revision=revision+1,updated_at=clock_timestamp()
    where source_run=new.id;
  return new;
end;
$$;
revoke all on function public.invalidate_notice_setup() from public,anon,authenticated,service_role;
drop trigger if exists invalidate_notice_setup on public.agent_runs;
create trigger invalidate_notice_setup after update of revision on public.agent_runs
  for each row when (old.revision is distinct from new.revision and old.definition->>'workflow'='contract-notice@1')
  execute function public.invalidate_notice_setup();

-- Migration date: 2026-12-29
-- One approved report revision can be filed once to Google Drive, by the reviewer who approved it.
-- An app is off until a firm administrator, or the owner of a personal workspace, turns it on.
-- Rows are never updated or deleted, so the table is also the history.
create table if not exists public.app_policies (
  id bigint generated always as identity primary key,
  org_id uuid references public.organizations(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete cascade,
  app text not null check (app='google-drive-filing@1'),
  enabled boolean not null,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default clock_timestamp(),
  check ((org_id is null)<>(actor_id is null))
);
create index if not exists app_policies_latest on public.app_policies(app,(coalesce(org_id,actor_id)),id desc);
alter table public.app_policies enable row level security;
revoke all on public.app_policies from public,anon,authenticated,service_role;

create table if not exists public.report_filings (
  id uuid primary key default gen_random_uuid(),
  -- One copy per revision, whoever files it.
  version_id uuid not null unique references public.work_product_versions(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  approval_id uuid not null references public.work_product_review_events(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  grant_id uuid not null,
  -- The account, folder, people with access, file name and the Drive ID reserved for this copy.
  destination jsonb not null,
  file_sha256 text not null check (file_sha256 ~ '^[a-f0-9]{64}$'),
  size integer not null check (size between 1 and 10485760),
  -- The exact reviewed file, base64. Held only until the filing ends.
  content text,
  checkpoint text not null,
  expires_at timestamptz not null,
  state text not null check (state in ('review','queued','dispatching','partial','filed','cancelled','expired','blocked')),
  reason text,
  lookup_only boolean not null default false,
  sent_at timestamptz,
  -- An earlier send of this same copy had no answer.
  resent boolean not null default false,
  job_id uuid unique,
  receipt jsonb,
  events jsonb not null default '[]',
  updated_at timestamptz not null default clock_timestamp(),
  check ((state='filed')=(receipt is not null)),
  check (content is not null or state in ('filed','cancelled','expired','blocked'))
);
create index if not exists report_filings_actor on public.report_filings(actor_id,updated_at desc);
alter table public.report_filings enable row level security;
revoke all on public.report_filings from public,anon,authenticated,service_role;

-- Pass p_lock before protected work. The caller's transaction then finishes before the app is turned off, or sees it.
create or replace function public.app_enabled(p_org uuid,p_actor uuid,p_lock boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_lock then perform pg_advisory_xact_lock_shared(hashtextextended('app:'||coalesce(p_org,p_actor)::text,0)); end if;
  return coalesce((select enabled from public.app_policies where app='google-drive-filing@1'
    and coalesce(org_id,actor_id)=coalesce(p_org,p_actor) order by id desc limit 1),false);
end;
$$;
revoke all on function public.app_enabled(uuid,uuid,boolean) from public,anon,authenticated,service_role;

-- The connection the reviewer saw must still be theirs, turned on and allowed to create files.
create or replace function public.filing_connection_current(p_actor uuid,p_org uuid,p_grant uuid,p_destination jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.user_google_drive_tokens t where t.user_id=p_actor and t.org_id is not distinct from p_org
    and t.grant_id=p_grant and t.enabled and not t.read_only
    and not ('google_drive_create_file'=any(t.disabled_tools))
    and not ((p_destination->'folder'->>'is_new')::boolean and 'google_drive_create_folder'=any(t.disabled_tools))
    for share;
  return found;
end;
$$;
revoke all on function public.filing_connection_current(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function public.report_filing_checkpoint(f public.report_filings)
returns text language sql immutable set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array('file-report@1',f.id,f.actor_id,f.project_id,f.org_id,f.version_id,
    f.approval_id,f.grant_id,f.destination,f.file_sha256,f.size,extract(epoch from f.expires_at))::text,'UTF8')),'hex');
$$;
revoke all on function public.report_filing_checkpoint(public.report_filings) from public,anon,authenticated,service_role;

-- Checks the report, its approval and evidence, and that this person is the reviewer who approved it.
-- Passing the file hash also records the release, exactly as a download does.
create or replace function public.filing_report_current(
  p_actor uuid,p_org uuid,p_version uuid,p_approval uuid,p_evidence text,p_file text
) returns boolean language plpgsql security invoker set search_path='' as $$
declare
  product public.work_products%rowtype;
  address text;
  prepared jsonb;
begin
  select w.* into product from public.work_products w join public.work_product_versions v on v.work_product_id=w.id
    join public.projects p on p.id=w.project_id
    join public.work_product_review_events e on e.version_id=v.id and e.id=p_approval and e.actor_id=p_actor
    where v.id=p_version and p.org_id is not distinct from p_org;
  if not found then return false; end if;
  select email into address from auth.users where id=p_actor;
  prepared := public.authorize_work_product_approved_export(product.project_id,product.id,p_version,p_actor,address,
    p_approval,case when p_file is not null then p_evidence end,p_file);
  return p_file is not null or p_evidence is null or prepared->'approval'->>'evidence_sha256'=p_evidence;
exception
  -- A busy row is not a refusal. Let the caller try again.
  when raise_exception or no_data_found or insufficient_privilege then return false;
end;
$$;
revoke all on function public.filing_report_current(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;

create or replace function public.report_filings(p_actor uuid,p_org uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := p_data->>'action';
  address text;
  can_manage boolean := p_org is null;
  policy public.app_policies%rowtype;
  f public.report_filings%rowtype;
  event_name text;
  current_grant uuid;
begin
  select email into strict address from auth.users where id=p_actor;
  if p_org is not null then
    select m.role in ('owner','admin') into can_manage from public.org_members m join public.organizations o on o.id=m.org_id
      where m.org_id=p_org and m.user_id=p_actor and o.deleted_at is null and o.kind<>'personal' for share of m,o;
    if not found then raise no_data_found; end if;
  end if;

  -- An unanswered review keeps no copy. One that may have been sent keeps it, so the same file can be checked or resent.
  update public.report_filings set state=case when sent_at is null then 'expired' else 'partial' end,
      reason=case when sent_at is not null then 'missing' end,content=case when sent_at is not null then content end,updated_at=clock_timestamp(),
      events=events||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event','expired'))
    where actor_id=p_actor and state='review' and expires_at<=clock_timestamp();

  if op='policy' then
    if not can_manage then raise no_data_found; end if;
    perform pg_advisory_xact_lock(hashtextextended('app:'||coalesce(p_org,p_actor)::text,0));
    select * into policy from public.app_policies where app='google-drive-filing@1'
      and coalesce(org_id,actor_id)=coalesce(p_org,p_actor) order by id desc limit 1;
    if coalesce(policy.id,0) is distinct from (p_data->>'revision')::bigint then raise exception 'policy_changed'; end if;
    if coalesce(policy.enabled,false) is distinct from (p_data->>'enabled')::boolean then
      insert into public.app_policies(org_id,actor_id,app,enabled,changed_by)
        values(p_org,case when p_org is null then p_actor end,'google-drive-filing@1',(p_data->>'enabled')::boolean,p_actor);
    end if;
  elsif op='target' then
    -- What to render, before anything is asked of Google.
    if not public.app_enabled(p_org,p_actor,false) then raise exception 'app_off' using errcode='NW403'; end if;
    if not public.filing_report_current(p_actor,p_org,(p_data->>'version_id')::uuid,(p_data->>'approval_id')::uuid,null,null) then
      raise exception 'report_changed';
    end if;
    if exists(select 1 from public.report_filings where version_id=(p_data->>'version_id')::uuid
      and state in ('queued','dispatching','partial','filed')) then raise exception 'already_filing'; end if;
    return (select jsonb_build_object('project_id',w.project_id,'product_id',w.id) from public.work_product_versions v
      join public.work_products w on w.id=v.work_product_id where v.id=(p_data->>'version_id')::uuid);
  elsif op='prepare' then
    if not public.app_enabled(p_org,p_actor,true) then raise exception 'app_off' using errcode='NW403'; end if;
    f.version_id := (p_data->>'version_id')::uuid;
    -- Two tabs, or an old and a new reviewer, prepare in turn.
    perform pg_advisory_xact_lock(hashtextextended('filing:'||f.version_id::text,0));
    f.approval_id := (p_data->>'approval_id')::uuid;
    f.grant_id := (p_data->>'grant_id')::uuid;
    f.destination := p_data->'destination';
    if not public.filing_report_current(p_actor,p_org,f.version_id,f.approval_id,null,null) then raise exception 'report_changed'; end if;
    if not public.filing_connection_current(p_actor,p_org,f.grant_id,f.destination) then raise exception 'connection_changed'; end if;
    perform 1 from public.report_filings where version_id=f.version_id and state in ('queued','dispatching','partial','filed') for update;
    if found then raise exception 'already_filing'; end if;
    select w.project_id into f.project_id from public.work_product_versions v join public.work_products w on w.id=v.work_product_id
      where v.id=f.version_id;
    f.id := coalesce((select id from public.report_filings where version_id=f.version_id),gen_random_uuid());
    f.actor_id := p_actor;
    f.org_id := p_org;
    f.file_sha256 := p_data->>'file_sha256';
    f.size := (p_data->>'size')::integer;
    f.content := p_data->>'content';
    if encode(sha256(decode(f.content,'base64')),'hex') is distinct from f.file_sha256 then raise exception 'report_changed'; end if;
    f.expires_at := clock_timestamp()+interval '15 minutes';
    f.checkpoint := public.report_filing_checkpoint(f);
    insert into public.report_filings as t(id,version_id,project_id,org_id,approval_id,actor_id,grant_id,destination,file_sha256,
        size,content,checkpoint,expires_at,state,events)
      values(f.id,f.version_id,f.project_id,f.org_id,f.approval_id,f.actor_id,f.grant_id,f.destination,f.file_sha256,
        f.size,f.content,f.checkpoint,f.expires_at,'review',
        jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event','prepared','actor',p_actor)))
      on conflict(version_id) do update set project_id=excluded.project_id,org_id=excluded.org_id,approval_id=excluded.approval_id,
        actor_id=excluded.actor_id,grant_id=excluded.grant_id,destination=excluded.destination,file_sha256=excluded.file_sha256,
        size=excluded.size,content=excluded.content,checkpoint=excluded.checkpoint,expires_at=excluded.expires_at,state='review',
        reason=null,lookup_only=false,sent_at=null,resent=false,job_id=null,events=t.events||excluded.events,updated_at=clock_timestamp();
  elsif op in ('approve','cancel','check','renew') then
    if op in ('approve','renew') and not public.app_enabled(p_org,p_actor,true) then raise exception 'app_off' using errcode='NW403'; end if;
    select * into f from public.report_filings where id=(p_data->>'filing_id')::uuid and actor_id=p_actor
      and org_id is not distinct from p_org for update;
    if not found then raise no_data_found; end if;
    if f.checkpoint is distinct from p_data->>'checkpoint' then raise exception 'filing_changed'; end if;
    if op='approve' and f.state='review' then
      if f.expires_at<=clock_timestamp() or f.checkpoint is distinct from public.report_filing_checkpoint(f) then raise exception 'filing_changed'; end if;
      if not public.filing_report_current(p_actor,p_org,f.version_id,f.approval_id,f.destination->>'evidence_sha256',null) then
        raise exception 'report_changed';
      end if;
      if not public.filing_connection_current(p_actor,p_org,f.grant_id,f.destination) then raise exception 'connection_changed'; end if;
      f.state := 'queued';
      f.lookup_only := false;
      event_name := 'approved';
    elsif op='approve' and f.state in ('queued','dispatching','filed') then null; -- The same approval, sent twice.
    elsif op='cancel' and (f.state='review' or (f.state='queued' and not f.lookup_only)) then
      if f.sent_at is null then f.state := 'cancelled'; f.content := null;
      else f.state := 'partial'; f.reason := 'missing'; end if;
      event_name := 'cancelled';
    elsif op='cancel' and f.state='cancelled' then null;
    elsif op='check' and f.state='partial' then
      f.state := 'queued';
      f.lookup_only := true;
      event_name := 'check_requested';
    elsif op='renew' and f.state='partial' and f.reason='missing' then
      -- The same file, folder and reserved ID. Drive refuses a second file with that ID, so a late first copy cannot be doubled.
      select t.grant_id into current_grant from public.user_google_drive_tokens t where t.user_id=p_actor
        and t.org_id is not distinct from p_org and (t.grant_id=f.grant_id or t.account_email=f.destination->>'account');
      if current_grant is null then raise exception 'connection_changed'; end if;
      f.grant_id := current_grant;
      f.expires_at := clock_timestamp()+interval '15 minutes';
      f.checkpoint := public.report_filing_checkpoint(f);
      f.state := 'review';
      f.resent := true;
      event_name := 'prepared';
    else raise exception 'filing_changed';
    end if;
    if event_name is not null then
      if f.state='queued' then
        f.reason := null;
        f.job_id := gen_random_uuid();
        insert into public.db_jobs(id,kind,payload,max_attempts) values(f.job_id,'report.file','{}',3);
      end if;
      update public.report_filings set state=f.state,reason=f.reason,lookup_only=f.lookup_only,resent=f.resent,content=f.content,job_id=f.job_id,
        grant_id=f.grant_id,expires_at=f.expires_at,checkpoint=f.checkpoint,updated_at=clock_timestamp(),
        events=events||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event',event_name,'actor',p_actor)) where id=f.id;
    end if;
  elsif op<>'list' then raise exception 'invalid_filing_action' using errcode='22023';
  end if;

  select * into policy from public.app_policies where app='google-drive-filing@1'
    and coalesce(org_id,actor_id)=coalesce(p_org,p_actor) order by id desc limit 1;
  return jsonb_build_object(
    'policy',jsonb_build_object('enabled',coalesce(policy.enabled,false),'revision',coalesce(policy.id,0),'can_manage',can_manage,
      'changed_at',policy.changed_at,'changed_by',case when can_manage then (select email from auth.users where id=policy.changed_by) end),
    'reports',array(select jsonb_build_object('version_id',v.id,'product_id',w.id,'project_id',p.id,'title',v.title,'revision',v.revision,
        'matter',p.name,'approval_id',e.id,'approved_at',e.created_at,
        'ready',coalesce(w.current_version_id=v.id and last_event.id=e.id and e.action='approve' and r.user_id=p_actor and r.assigned_at<=e.created_at
          and public.read_work_product_notice_evidence_status(p.id,p_actor,address,v.id)='current',false),
        'filing',case when t.actor_id=p_actor then jsonb_build_object('id',t.id,'state',t.state,'reason',t.reason,'checkpoint',t.checkpoint,
          'expires_at',t.expires_at,'destination',t.destination-'evidence_sha256'-'file_id','file_sha256',t.file_sha256,'size',t.size,
          'checking',t.lookup_only and t.state='queued','resend',t.resent,'receipt',t.receipt,
          'events',(select coalesce(jsonb_agg(value-'actor' order by n desc),'[]') from jsonb_array_elements(t.events) with ordinality x(value,n)
            where n>jsonb_array_length(t.events)-20)) end,
        'filed_by_other',t.actor_id is distinct from p_actor and t.state in ('queued','dispatching','partial','filed'))
      from public.work_product_versions v join public.work_products w on w.id=v.work_product_id
        join public.projects p on p.id=w.project_id
        cross join lateral (select l.id from public.work_product_review_events l where l.version_id=v.id order by l.position desc limit 1) last_event
        left join public.report_filings t on t.version_id=v.id
        join public.work_product_review_events e on e.id=case when t.actor_id=p_actor and t.state not in ('cancelled','expired','blocked')
          then t.approval_id else last_event.id end
        left join public.work_product_reviewers r on r.project_id=p.id
      where p.org_id is not distinct from p_org and p.archived_at is null
        and (t.actor_id=p_actor or (w.current_version_id=v.id and e.action='approve' and e.actor_id=p_actor))
        and coalesce(public.project_access_role(p.id,p.user_id,p.org_id,p_actor::text,address),'') in ('owner','editor')
      order by coalesce(t.state in ('partial','review','queued','dispatching') and t.actor_id=p_actor,false) desc,
        coalesce(t.updated_at,e.created_at) desc limit 20));
end;
$$;
revoke all on function public.report_filings(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.report_filings(uuid,uuid,jsonb) to service_role;

-- Each call is one transaction of the worker that holds the claim. Only 'intent' releases the file.
create or replace function public.report_filing_step(
  p_job uuid,p_attempt integer,p_claimed_at timestamptz,p_phase text,p_data jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  j public.db_jobs%rowtype;
  f public.report_filings%rowtype;
  event_name text;
  result jsonb;
begin
  select * into j from public.db_jobs where id=p_job and kind='report.file' and status='running'
    and attempts=p_attempt and claimed_at=p_claimed_at for update;
  if not found then return null; end if;
  select * into f from public.report_filings where job_id=j.id and state in ('queued','dispatching');
  if not found then return null; end if;
  if j.claimed_at<=clock_timestamp()-interval '600 seconds' then raise exception 'expired_filing_claim'; end if;
  if p_phase='intent' and not public.app_enabled(f.org_id,f.actor_id,true) then
    p_phase := 'refuse';
    p_data := '{"reason":"app_off"}';
  end if;
  -- Take the filing after the policy lock, in the same order as a decision.
  select * into f from public.report_filings where id=f.id and job_id=j.id and state in ('queued','dispatching') for update;
  if not found then return null; end if;

  if p_phase='inspect' then
    return jsonb_build_object('id',f.id,'actor_id',f.actor_id,'org_id',f.org_id,'grant_id',f.grant_id,'destination',f.destination,
      'file_sha256',f.file_sha256,'check_only',f.lookup_only or f.state='dispatching');
  elsif p_phase='intent' and f.state='queued' and not f.lookup_only then
    if f.expires_at<=clock_timestamp() then
      f.state := 'expired';
    elsif f.checkpoint is distinct from public.report_filing_checkpoint(f)
      or not public.filing_report_current(f.actor_id,f.org_id,f.version_id,f.approval_id,f.destination->>'evidence_sha256',f.file_sha256) then
      f.state := 'blocked';
      f.reason := 'report_changed';
    elsif not public.filing_connection_current(f.actor_id,f.org_id,f.grant_id,f.destination) then
      f.state := 'blocked';
      f.reason := 'connection_changed';
    else
      f.state := 'dispatching';
      f.sent_at := coalesce(f.sent_at,clock_timestamp());
      result := jsonb_build_object('content',f.content);
    end if;
    event_name := case f.state when 'dispatching' then 'sending' else f.state end;
  elsif p_phase='record' and p_data->>'file_id'=f.destination->>'file_id' and p_data->>'sha256'=f.file_sha256 then
    f.state := 'filed';
    f.reason := null;
    f.receipt := p_data||jsonb_build_object('at',clock_timestamp());
    event_name := 'filed';
  elsif p_phase='pause' and p_data->>'reason' in ('unknown','missing','mismatch','connection_changed') then
    f.state := 'partial';
    f.reason := p_data->>'reason';
    event_name := case f.reason when 'missing' then 'not_found' else 'outcome_unknown' end;
  elsif p_phase='refuse' and p_data->>'reason' in ('app_off','folder_changed','connection_changed','rejected') then
    -- Google confirmed it stored nothing, or nothing was sent.
    f.state := 'blocked';
    f.reason := p_data->>'reason';
    event_name := 'blocked';
  else raise exception 'invalid_filing_step';
  end if;
  -- A resend that stops before it leaves must not forget that the first copy may exist.
  if f.state in ('blocked','expired') and f.resent then
    f.state := 'partial';
    f.reason := 'missing';
  end if;
  update public.report_filings set state=f.state,reason=f.reason,sent_at=f.sent_at,receipt=f.receipt,updated_at=clock_timestamp(),
    content=case when f.state in ('dispatching','partial') then content end,
    events=events||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('at',clock_timestamp(),'event',event_name,'reason',f.reason))) where id=f.id;
  return result;
end;
$$;
revoke all on function public.report_filing_step(uuid,integer,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.report_filing_step(uuid,integer,timestamptz,text,jsonb) to service_role;

-- A job that runs out of attempts never leaves a filing looking busy.
create or replace function public.failed_report_filing() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.report_filings set updated_at=clock_timestamp(),
      state=case when sent_at is null then 'blocked' else 'partial' end,
      reason=case when sent_at is null then 'worker_failed' else 'unknown' end,
      content=case when sent_at is not null then content end,
      events=events||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'event','worker_failed'))
    where job_id=new.id and state in ('queued','dispatching');
  return new;
end;
$$;
revoke all on function public.failed_report_filing() from public,anon,authenticated,service_role;
drop trigger if exists failed_report_filing on public.db_jobs;
create trigger failed_report_filing after update of status on public.db_jobs
  for each row when (new.kind='report.file' and new.status='failed') execute function public.failed_report_filing();

insert into public.schema_migrations (filename) values
  ('20260419_tabular_chat_jsonb.sql'),
  ('20260421_01_docx_editing.sql'),
  ('20260421_02_user_api_keys.sql'),
  ('20260423_01_docx_editing_wids.sql'),
  ('20260423_02_docx_version_number.sql'),
  ('20260424_01_docx_version_display_name.sql'),
  ('20260424_02_docx_version_number_upload.sql'),
  ('20260427_01_move_storage_to_versions.sql'),
  ('20260427_02_tabular_review_shared_with.sql'),
  ('20260427_03_user_profile_organisation.sql'),
  ('20260428_workflow_shares_unique.sql'),
  ('20260502_secure_user_api_keys.sql'),
  ('20260508_01_revoke_client_grants_backend_tables.sql'),
  ('20260508_02_revoke_client_grants_user_profiles.sql'),
  ('20260509_add_openai_user_api_key_provider.sql'),
  ('20260511_contact_messages.sql'),
  ('20260513_projects_shared_with_jsonb.sql'),
  ('20260517_tabular_review_document_ids.sql'),
  ('20260523_courtlistener_bulk_indexes.sql'),
  ('20260528_01_add_courtlistener_user_api_key_provider.sql'),
  ('20260528_02_add_openrouter_user_api_key_provider.sql'),
  ('20260528_03_user_profile_model_preferences.sql'),
  ('20260602_01_add_document_version_file_metadata.sql'),
  ('20260602_02_add_document_version_filename_temp.sql'),
  ('20260602_03_drop_documents_file_metadata.sql'),
  ('20260602_04_drop_documents_filename.sql'),
  ('20260603_drop_structure_tree.sql'),
  ('20260606_oss_schema_diff.sql'),
  ('20260610_01_soft_deleted_document_versions.sql'),
  ('20260610_02_user_profile_mfa_on_login.sql'),
  ('20260611_user_profile_legal_research_us.sql'),
  ('20260613_01_chats_overview_rpc.sql'),
  ('20260613_02_projects_overview_rpc.sql'),
  ('20260613_03_tabular_reviews_overview_rpc.sql'),
  ('20260613_04_user_mcp_connectors.sql'),
  ('20260613_05_workflows_overview_rpc.sql'),
  ('20260615_01_mcp_connector_oauth.sql'),
  ('20260625_01_workflow_metadata.sql'),
  ('20260629_01_workflow_open_source_submissions.sql'),
  ('20260703_01_user_profile_email.sql'),
  ('20260703_02_project_practice.sql'),
  ('20260704_01_chat_message_citations.sql'),
  ('20260710_01_library_documents.sql'),
  ('20260716_01_chat_messages_workflow.sql'),
  ('20260724_02_tabular_folder_rows.sql'),
  ('20260726_01_tabular_reviews_pagination.sql'),
  ('20260727_01_tabular_review_ids_overview.sql'),
  ('20260728_audit_events.sql'),
  ('20260731_01_document_version_content_sha256.sql'),
  ('20260805_01_narrow_service_role_grants.sql'),
  ('20260807_01_projects_and_workflows_overview_pagination.sql'),
  ('20260809_01_word_addin_chats.sql'),
  ('20260811_01_workflow_restructure.sql'),
  ('20260811_02_workflow_addon_pack_folders.sql'),
  ('20260812_01_collection_pagination_queries.sql'),
  ('20260813_01_user_id_foreign_keys.sql'),
  ('20260813_02_user_dark_mode.sql'),
  ('20260814_01_normalize_project_sharing_emails.sql'),
  ('20260814_02_assistant_quick_actions.sql'),
  ('20260818_01_user_router_models.sql'),
  ('20260818_02_add_vercel_user_api_key_provider.sql'),
  ('20260819_01_auth_email_confirmation.sql'),
  ('20260819_01_harden_replace_user_router_models.sql'),
  ('20260819_02_quick_action_surfaces.sql'),
  ('20260820_01_add_opencode_go_user_api_key_provider.sql'),
  ('20260820_02_word_document_edits.sql'),
  ('20260821_01_google_oauth_profiles.sql'),
  ('20260821_02_password_capability.sql'),
  ('20260822_01_resolve_folder_upload_paths.sql'),
  ('20260822_01_tabular_generation_lease.sql'),
  ('20260823_01_unified_workflow_catalog.sql'),
  ('20260825_01_auth_handoff_tickets.sql'),
  ('20260826_01_task_model_selection.sql'),
  ('20260826_02_rename_last_selected_chat_model.sql'),
  ('20260826_03_chat_reasoning_selection.sql'),
  ('20260827_01_tabular_chat_model_reasoning.sql'),
  ('20260827_02_reasoning_max.sql'),
  ('20260827_03_remove_minimal_reasoning.sql'),
  ('20260828_02_upload_sessions.sql'),
  ('20260829_01_db_jobs.sql'),
  ('20260901_01_transparent_tables.sql'),
  ('20260901_02_project_visibility_scopes.sql'),
  ('20260901_03_workflow_assets_as_documents.sql'),
  ('20260904_01_organization_access.sql'),
  ('20260904_02_migrate_legacy_sharing.sql'),
  ('20260905_01_scoped_memory_files.sql'),
  ('20260908_01_remove_transparent_tables.sql'),
  ('20260909_01_memory_safety_boundaries.sql'),
  ('20260914_01_document_lifecycle.sql'),
  ('20260915_01_cleanup_drain_and_rollout.sql'),
  ('20260916_01_upload_document_row_created.sql'),
  ('20260917_01_organization_access_followup.sql'),
  ('20260917_02_memory_followup.sql'),
  ('20260921_01_chat_activity.sql'),
  ('20260921_02_google_drive_integration.sql'),
  ('20260922_01_google_workspace.sql'),
  ('20260930_01_workflow_metadata_access.sql'),
  ('20261001_01_connector_write_access.sql'),
  ('20261002_01_google_drive_writes.sql'),
  ('20261002_02_google_drive_account_email.sql'),
  ('20261002_03_connector_read_only.sql'),
  ('20261002_04_remove_user_time_zone.sql'),
  ('20261002_05_mcp_oauth_grants.sql'),
  ('20261002_06_user_custom_instructions.sql'),
  ('20261006_01_user_response_style.sql'),
  ('20261007_01_add_mistral_user_api_key_provider.sql'),
  ('20261008_01_email_change_moves_grants.sql'),
  ('20261008_02_document_version_textless_pages.sql'),
  ('20261008_03_bedrock_azure_user_api_keys.sql'),
  ('20261009_01_vertex_foundry_xai_custom_user_api_keys.sql'),
  ('20261009_02_user_api_key_enabled.sql'),
  ('20261009_03_schema_migrations.sql'),
  ('20261011_01_org_owner_role.sql'),
  ('20261011_02_workspace_list_filter.sql'),
  ('20261011_03_org_private_by_default.sql'),
  ('20261012_01_public_private_list_scopes.sql'),
  ('20261012_02_org_api_keys.sql'),
  ('20261012_03_org_router_models.sql'),
  ('20261012_04_org_owner_private_access.sql'),
  ('20261012_05_org_logos.sql'),
  ('20261012_06_personal_organizations.sql'),
  ('20261012_07_standalone_org_content.sql'),
  ('20261013_01_member_handover.sql'),
  ('20261013_02_workspace_memory.sql'),
  ('20261013_03_workspace_library.sql'),
  ('20261013_04_public_member_handover.sql'),
  ('20261013_05_org_departure_retention.sql'),
  ('20261013_06_org_departure_listing.sql'),
  ('20261014_01_user_profile_photos.sql'),
  ('20261014_02_validate_user_profile_photos.sql'),
  ('20261014_03_organization_audit_lifecycle.sql'),
  ('20261014_04_org_private_content_access.sql'),
  ('20261014_05_audit_private_content_access.sql'),
  ('20261014_06_audit_actor_picker.sql'),
  ('20261014_07_org_lifecycle_review_fixes.sql'),
  ('20261014_08_paginate_organization_audit.sql'),
  ('20261015_01_document_text_search.sql'),
  ('20261015_02_tabular_review_updated_sort.sql'),
  ('20261015_03_tabular_review_history_status.sql'),
  ('20261015_04_tabular_review_creator_filter.sql'),
  ('20261016_01_tabular_review_generation_activity.sql'),
  ('20261016_02_playbooks.sql'),
  ('20261017_01_playbook_autosave_workspaces.sql'),
  ('20261017_02_playbook_content_column.sql'),
  ('20261017_03_playbook_sources.sql'),
  ('20261017_04_playbook_access.sql'),
  ('20261017_05_playbook_reviews.sql'),
  ('20261017_06_remove_unused_playbook_structure.sql'),
  ('20261017_07_playbook_storage_cleanup.sql'),
  ('20261017_08_user_web_search.sql'),
  ('20261018_01_remove_playbook_global_guidance.sql'),
  ('20261018_02_playbook_run_history_index.sql'),
  ('20261019_01_playbook_run_scope.sql'),
  ('20261020_01_playbook_import_status.sql'),
  ('20261020_02_web_search_api_keys.sql'),
  ('20261020_03_playbook_import_target_version.sql'),
  ('20261021_01_chat_subagent_runs.sql'),
  ('20261021_02_user_subagent_defaults.sql'),
  ('20261021_03_user_response_details.sql'),
  ('20261021_04_word_chat_message_playbook.sql'),
  ('20261022_01_workspace_connectors.sql'),
  ('20261024_01_org_keys_central_only.sql'),
  ('20261024_02_workspace_scoped_data_deletion.sql'),
  ('20261024_03_backfill_project_child_org_id.sql'),
  ('20261024_04_org_member_data_policy.sql'),
  ('20261027_01_document_text_failed_jobs.sql'),
  ('20261029_01_chat_overview_candidates.sql'),
  ('20261030_01_document_cleanup_path_indexes.sql'),
  ('20261030_02_audit_actor_index_seeks.sql'),
  ('20261030_03_private_item_point_lookup.sql'),
  ('20261030_04_forward_document_references.sql'),
  ('20261030_05_project_list_candidates.sql'),
  ('20261030_06_review_list_candidates.sql'),
  ('20261030_07_workflow_list_candidates.sql'),
  ('20261030_08_library_typed_owner_lookup.sql'),
  ('20261030_09_search_project_verdict_once.sql'),
  ('20261030_10_audit_distinct_resource_verdicts.sql'),
  ('20261030_11_departure_affected_root_locks.sql'),
  ('20261030_20_project_directory_page_first.sql'),
  ('20261030_21_project_participation_before_page.sql'),
  ('20261101_01_list_candidate_indexes_online.sql'),
  ('20261101_02_foreign_key_indexes.sql'),
  ('20261101_03_member_lookup_by_uuid.sql'),
  ('20261101_04_org_visibility_indexes.sql'),
  ('20261101_05_member_list_candidates.sql'),
  ('20261101_06_departure_email_index_joins.sql'),
  ('20261101_07_document_reference_indexes.sql'),
  ('20261101_08_departure_reverse_references.sql'),
  ('20261101_09_departure_fence_standalone_documents.sql'),
  ('20261101_10_private_document_access_anchored.sql'),
  ('20261101_11_audit_page_event_lookup.sql'),
  ('20261101_12_overview_counts_after_page.sql'),
  ('20261101_13_document_text_search_per_version.sql'),
  ('20261101_14_claim_jobs_index_order.sql'),
  ('20261101_15_db_jobs_payload_indexes.sql'),
  ('20261101_16_folder_name_indexes.sql'),
  ('20261101_17_ownerless_items_set_based.sql'),
  ('20261101_18_departure_root_candidates.sql'),
  ('20261101_19_audit_username_filter_actors.sql'),
  ('20261101_20_private_catalogue_indexes.sql'),
  ('20261101_21_private_catalogue_paged_per_kind.sql'),
  ('20261101_22_document_text_unfinished_index.sql'),
  ('20261101_23_document_text_backfill_from_unfinished.sql'),
  ('20261101_24_wipe_memory_files_batch.sql'),
  ('20261116_01_matter_metadata.sql'),
  ('20261117_01_work_products.sql'),
  ('20261117_02_upload_publication_access.sql'),
  ('20261117_03_draft_recovery.sql'),
  ('20261211_01_research_memos.sql'),
  ('20261212_01_research_assessments.sql'),
  ('20261212_02_research_assessment_context.sql'),
  ('20261215_01_work_product_source_replacements.sql'),
  ('20261215_02_work_product_claim_assessments.sql'),
  ('20261215_03_work_product_missing_claim_sources.sql'),
  ('20261215_04_research_memo_successors.sql'),
  ('20261217_01_work_product_notice_evidence.sql'),
  ('20261217_02_work_product_reviews.sql'),
  ('20261217_03_work_product_approved_exports.sql'),
  ('20261219_01_governed_research_runs.sql'),
  ('20261219_02_agent_filing_checkpoints.sql'),
  ('20261220_01_contract_notice_runs.sql'),
  ('20261220_02_notice_intake.sql'),
  ('20261220_03_assistant_routing.sql'),
  ('20261221_01_assistant_matter_memory.sql'),
  ('20261221_02_live_research_memo.sql'),
  ('20261221_03_research_memo_folio.sql'),
  ('20261221_04_matter_agent_runs.sql'),
  ('20261221_05_private_notice_agents.sql'),
  ('20261222_01_agent_library.sql'),
  ('20261223_01_notice_review_teams.sql'),
  ('20261223_02_agent_builder.sql'),
  ('20261227_01_private_review_reuse.sql'),
  ('20261229_01_agent_permissions.sql'),
  ('20261229_02_agent_tools.sql'),
  ('20261229_03_agent_versions.sql'),
  ('20261229_04_agent_evaluations.sql'),
  ('20261229_05_firm_agents.sql'),
  ('20261229_06_notice_schedules.sql'),
  ('20261229_07_report_filings.sql')
on conflict (filename) do nothing;
