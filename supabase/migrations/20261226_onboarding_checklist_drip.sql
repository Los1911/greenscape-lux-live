-- Operator onboarding checklist drip — Dec 26, 2026 (Carlos approved:
-- "And make it a real check list").
--
-- Backs the onboarding-checklist-email Edge Function: a day 2 / day 5 /
-- day 10 email drip for operators whose REAL checklist (computed live by
-- the shared onboardingChecklist computation) is still incomplete.
--
-- ENROLLMENT (hard rule): a landscaper is enrolled ONLY by the AFTER
-- INSERT trigger below, so only records created AFTER this migration is
-- applied ever get a drip row. All pre-existing records — including
-- Brad (begreenlawnmaintenance@gmail.com) — are structurally excluded;
-- there is no backfill. Rerunnable.

-- weekly_capacity already exists on production landscapers (integer,
-- added outside the migration history); this is a safeguard no-op.
alter table public.landscapers add column if not exists weekly_capacity integer;

create table if not exists public.landscaper_onboarding_drip (
  id uuid primary key default gen_random_uuid(),
  landscaper_id uuid not null unique references public.landscapers(id) on delete cascade,
  enrolled_at timestamptz not null default now(),
  stage1_sent_at timestamptz,
  stage2_sent_at timestamptz,
  stage3_sent_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.landscaper_onboarding_drip is
  'Onboarding checklist drip state (Dec 26, 2026). One row per landscaper created after deploy; stage flags are the atomic claim columns for the day 2/5/10 checklist emails; completed_at stops the drip permanently.';

-- Service-role only: the Edge Function reads/writes with the service key.
alter table public.landscaper_onboarding_drip enable row level security;
revoke all on public.landscaper_onboarding_drip from public, anon, authenticated;

create or replace function public.gsl_enroll_onboarding_drip()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.landscaper_onboarding_drip (landscaper_id)
  values (new.id)
  on conflict (landscaper_id) do nothing;
  return new;
end $$;

drop trigger if exists trg_landscaper_onboarding_drip on public.landscapers;
create trigger trg_landscaper_onboarding_drip
  after insert on public.landscapers
  for each row execute function public.gsl_enroll_onboarding_drip();

-- Hourly at :40 UTC — offset from reminder-engine (:10) and
-- monitoring-alerts-scan (:25). Calls the Edge Function with the vault
-- service-role key, the partner-notify-drain pattern.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'onboarding-checklist-drip') then
    perform cron.unschedule('onboarding-checklist-drip');
  end if;
end $$;

select cron.schedule('onboarding-checklist-drip', '40 * * * *',
  $cron$
    select net.http_post(
      url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/onboarding-checklist-email',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
      body := '{"source":"cron","run":"onboarding-checklist-drip"}'::jsonb
    );
  $cron$);

-- ------------------------------------------------------------- rollback ---
-- select cron.unschedule('onboarding-checklist-drip');
-- drop trigger if exists trg_landscaper_onboarding_drip on public.landscapers;
-- drop function if exists public.gsl_enroll_onboarding_drip();
-- drop table if exists public.landscaper_onboarding_drip;
