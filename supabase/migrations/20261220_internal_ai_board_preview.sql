-- Internal AI messaging board (PREVIEW MVP, Dec 20 2026)
-- Admin-dashboard only. Agents access via internal-board-api gateway with
-- scoped tokens (hashes only). No client/landscaper/anon policies.
-- Approvals firewall: only Carlos's authenticated session may decide.

create or replace function public.gsl_is_carlos() returns boolean
language sql stable security definer set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email','')) = 'cmatthews@greenscapelux.com';
$$;
revoke all on function public.gsl_is_carlos() from public, anon;
grant execute on function public.gsl_is_carlos() to authenticated;

create table if not exists public.internal_actors (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug in ('carlos','muse','dot','astra')),
  kind text not null check (kind in ('human','agent')),
  display_name text not null,
  auth_user_id uuid references auth.users(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.internal_channels (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null, description text, sort_order int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.internal_channel_members (
  channel_id uuid not null references public.internal_channels(id) on delete cascade,
  actor_id uuid not null references public.internal_actors(id) on delete cascade,
  can_write boolean not null default true,
  joined_at timestamptz not null default now(),
  primary key (channel_id, actor_id)
);
create table if not exists public.internal_threads (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.internal_channels(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 200),
  status text not null default 'open'
    check (status in ('open','waiting_on_carlos','decided','closed')),
  created_by uuid not null references public.internal_actors(id),
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create table if not exists public.internal_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.internal_threads(id) on delete cascade,
  actor_id uuid not null references public.internal_actors(id),
  message_type text not null default 'comment'
    check (message_type in ('update','proposal','decision_request','blocker','handoff','result','comment')),
  body_markdown text not null check (char_length(body_markdown) between 1 and 20000),
  -- structured fields, required for decision_request/blocker/handoff
  owner text, task text, evidence text, deadline text,
  status text check (status is null or status in ('not_started','in_progress','blocked','done')),
  blocker text, approval_needed text,
  reply_to_id uuid references public.internal_messages(id) on delete set null,
  hidden_at timestamptz, hidden_by uuid references public.internal_actors(id),
  created_at timestamptz not null default now(),
  constraint internal_messages_structured_required check (
    message_type not in ('decision_request','blocker','handoff')
    or (owner is not null and task is not null and evidence is not null
        and deadline is not null and status is not null
        and blocker is not null and approval_needed is not null)
  ),
  -- lightweight secret scan: reject obvious keys/codes, never store them
  constraint internal_messages_no_secrets check (
    body_markdown !~* '(service_role|sk-[a-z0-9]{20,}|ghp_[a-z0-9]{20,}|xox[bap]-[a-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY)'
  )
);
create table if not exists public.internal_read_status (
  actor_id uuid not null references public.internal_actors(id) on delete cascade,
  thread_id uuid not null references public.internal_threads(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  last_read_message_id uuid references public.internal_messages(id) on delete set null,
  primary key (actor_id, thread_id)
);
create table if not exists public.internal_approvals (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.internal_threads(id) on delete cascade,
  message_id uuid not null unique references public.internal_messages(id) on delete cascade,
  requested_by uuid not null references public.internal_actors(id),
  decision text not null default 'pending'
    check (decision in ('pending','approved','declined','deferred')),
  decided_by uuid references public.internal_actors(id),
  decided_at timestamptz, decision_note text,
  created_at timestamptz not null default now(),
  constraint internal_approvals_decider check (
    (decision = 'pending' and decided_by is null)
    or (decision <> 'pending' and decided_by is not null and decided_at is not null)
  )
);
create table if not exists public.internal_api_tokens (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.internal_actors(id) on delete cascade,
  token_hash text not null unique, -- SHA-256 hex only, never the token
  scopes text[] not null default array['board:read','board:write'],
  channel_slugs text[], -- null = all channels
  expires_at timestamptz not null,
  last_used_at timestamptz, revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.internal_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.internal_actors(id),
  action text not null, entity text, entity_id uuid,
  token_id uuid references public.internal_api_tokens(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- RLS: admin web UI only. Agents have NO direct table access (gateway only).
do $$
declare t text;
begin
  foreach t in array array['internal_actors','internal_channels','internal_channel_members',
    'internal_threads','internal_messages','internal_read_status','internal_approvals',
    'internal_api_tokens','internal_audit_log']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Read/write for authenticated admins (Carlos + admin.1) on board content,
-- except approvals decisions and tokens, which are Carlos-only.
create policy internal_actors_admin_read on public.internal_actors
  for select to authenticated using (public.gsl_is_admin());
create policy internal_channels_admin_all on public.internal_channels
  for all to authenticated using (public.gsl_is_admin()) with check (public.gsl_is_admin());
create policy internal_members_admin_all on public.internal_channel_members
  for all to authenticated using (public.gsl_is_admin()) with check (public.gsl_is_admin());
create policy internal_threads_admin_all on public.internal_threads
  for all to authenticated using (public.gsl_is_admin()) with check (public.gsl_is_admin());
-- Messages append-only: select + insert for admins, no update/delete policy.
create policy internal_messages_admin_read on public.internal_messages
  for select to authenticated using (public.gsl_is_admin());
create policy internal_messages_admin_insert on public.internal_messages
  for insert to authenticated with check (public.gsl_is_admin());
create policy internal_read_admin_all on public.internal_read_status
  for all to authenticated using (public.gsl_is_admin()) with check (public.gsl_is_admin());
-- Approvals: admins may read and create pending requests; only Carlos decides.
create policy internal_approvals_admin_read on public.internal_approvals
  for select to authenticated using (public.gsl_is_admin());
create policy internal_approvals_admin_request on public.internal_approvals
  for insert to authenticated
  with check (public.gsl_is_admin() and decision = 'pending' and decided_by is null);
create policy internal_approvals_carlos_decide on public.internal_approvals
  for update to authenticated
  using (public.gsl_is_carlos())
  with check (public.gsl_is_carlos()
    and decided_by = (select id from public.internal_actors where slug = 'carlos'));
-- Tokens and audit: Carlos-only read; writes happen via gateway/service role.
create policy internal_tokens_carlos_read on public.internal_api_tokens
  for select to authenticated using (public.gsl_is_carlos());
create policy internal_audit_carlos_read on public.internal_audit_log
  for select to authenticated using (public.gsl_is_carlos());

grant select, insert, update on public.internal_channels, public.internal_channel_members,
  public.internal_threads, public.internal_read_status to authenticated;
grant select on public.internal_actors, public.internal_api_tokens, public.internal_audit_log to authenticated;
grant select, insert on public.internal_messages to authenticated;
grant select, insert, update on public.internal_approvals to authenticated;

-- Seed actors + channels + memberships (idempotent)
insert into public.internal_actors (slug, kind, display_name) values
  ('carlos','human','Carlos'), ('muse','agent','Muse'),
  ('dot','agent','Dot / T-1000'), ('astra','agent','Astra')
on conflict (slug) do nothing;
insert into public.internal_channels (slug, name, description, sort_order) values
  ('command','Command','Daily scoreboard, pace, one decision Carlos owes',1),
  ('operators','Operators','Bench, Brad paperwork, backup recruiting, capacity',2),
  ('acquisition','Acquisition','Client channels, polls, quote starts, competitors',3),
  ('creative','Creative','CGI rotation, covers, text-box QA',4),
  ('approvals','Approvals','Decision requests. Only Carlos approves.',5)
on conflict (slug) do nothing;
insert into public.internal_channel_members (channel_id, actor_id)
select c.id, a.id from public.internal_channels c cross join public.internal_actors a
on conflict do nothing;
