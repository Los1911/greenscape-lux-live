-- Vendor trade categories Dec 15 2026. Rerunnable. Verify columns before deploying; frontend falls back pre-migration.
alter table public.landscapers add column if not exists specialties text[] not null default '{}';
alter table public.landscapers add column if not exists insurance_expiration date;
alter table public.landscapers add column if not exists certifications text;
alter table public.landscapers add column if not exists service_zip_codes text;
do $$ begin
 if not exists (select 1 from pg_constraint where conname='landscapers_specialties_valid') then
  alter table public.landscapers add constraint landscapers_specialties_valid check (specialties <@ array['landscaping','mulch_pine_straw','hedge_shrub','leaf_cleanup','sod','aeration_overseed','irrigation','tree_partner','pressure_washing','trash_out_junk','gutters','holiday_lighting','commercial_hoa','property_flip']::text[]);
 end if;
end $$;
create index if not exists landscapers_specialties_gin on public.landscapers using gin (specialties);
