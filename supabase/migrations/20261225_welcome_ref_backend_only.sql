-- Welcome reference, backend only — Dec 25, 2026 (Carlos's direction).
-- The confirmation number comes OUT of the welcome emails. Each operator /
-- partner record gets ONE stored reference (welcome_ref), minted once by a
-- BEFORE INSERT trigger, so a re-sent welcome can never mint a second one.
-- Support reads it from the record (admin views), never from the email.
-- Rerunnable.

alter table public.landscapers add column if not exists welcome_ref text;
alter table public.partner_profiles add column if not exists welcome_ref text;

create unique index if not exists landscapers_welcome_ref_key
  on public.landscapers (welcome_ref) where welcome_ref is not null;
create unique index if not exists partner_profiles_welcome_ref_key
  on public.partner_profiles (welcome_ref) where welcome_ref is not null;

create or replace function public.gsl_mint_landscaper_welcome_ref()
returns trigger language plpgsql as $$
begin
  if new.welcome_ref is null then
    loop
      new.welcome_ref := 'GSL-PRO-' || lpad(floor(random() * 1000000)::int::text, 6, '0');
      exit when not exists (select 1 from public.landscapers where welcome_ref = new.welcome_ref);
    end loop;
  end if;
  return new;
end $$;

create or replace function public.gsl_mint_partner_welcome_ref()
returns trigger language plpgsql as $$
begin
  if new.welcome_ref is null then
    loop
      new.welcome_ref := 'GSL-PARTNER-' || lpad(floor(random() * 1000000)::int::text, 6, '0');
      exit when not exists (select 1 from public.partner_profiles where welcome_ref = new.welcome_ref);
    end loop;
  end if;
  return new;
end $$;

drop trigger if exists trg_landscaper_welcome_ref on public.landscapers;
create trigger trg_landscaper_welcome_ref
  before insert on public.landscapers
  for each row execute function public.gsl_mint_landscaper_welcome_ref();

drop trigger if exists trg_partner_welcome_ref on public.partner_profiles;
create trigger trg_partner_welcome_ref
  before insert on public.partner_profiles
  for each row execute function public.gsl_mint_partner_welcome_ref();

-- Backfill existing records so support can use the ref for everyone already
-- on file. Per-row loop keeps the values unique.
do $$
declare r record; ref text;
begin
  for r in select id from public.landscapers where welcome_ref is null loop
    loop
      ref := 'GSL-PRO-' || lpad(floor(random() * 1000000)::int::text, 6, '0');
      exit when not exists (select 1 from public.landscapers where welcome_ref = ref);
    end loop;
    update public.landscapers set welcome_ref = ref where id = r.id;
  end loop;
  for r in select id from public.partner_profiles where welcome_ref is null loop
    loop
      ref := 'GSL-PARTNER-' || lpad(floor(random() * 1000000)::int::text, 6, '0');
      exit when not exists (select 1 from public.partner_profiles where welcome_ref = ref);
    end loop;
    update public.partner_profiles set welcome_ref = ref where id = r.id;
  end loop;
end $$;
