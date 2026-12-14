-- Admin-only lead tracking before a person submits a quote request.
-- This migration is committed for review only; it has not been applied to production.
create table if not exists public.client_prospects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  company_or_property text,
  email text,
  phone text,
  lead_source text not null default 'other'
    check (lead_source in ('website', 'referral', 'hoa', 'property_manager', 'neighborhood', 'partner', 'outbound', 'other')),
  service_interest text,
  stage text not null default 'new'
    check (stage in ('new', 'contacted', 'qualified', 'quoted', 'won', 'lost')),
  last_contacted_at timestamptz,
  next_follow_up_at date,
  notes text,
  converted_client_id uuid references public.clients(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists client_prospects_follow_up_idx
  on public.client_prospects (next_follow_up_at, created_at)
  where stage not in ('won', 'lost');

create index if not exists client_prospects_stage_idx
  on public.client_prospects (stage, created_at desc);

alter table public.client_prospects enable row level security;

revoke all on table public.client_prospects from anon, public;
grant select, insert, update, delete on table public.client_prospects to authenticated;

drop policy if exists client_prospects_admin_all on public.client_prospects;
create policy client_prospects_admin_all
  on public.client_prospects
  for all
  to authenticated
  using (public.glx_is_admin())
  with check (public.glx_is_admin());
