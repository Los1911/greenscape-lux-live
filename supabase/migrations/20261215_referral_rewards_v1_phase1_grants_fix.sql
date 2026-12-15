-- GreenScape Lux Referral Rewards V1 Phase 1 grants fix (Dec 15, 2026)
-- Supabase default privileges grant authenticated broad table access on new
-- public tables. The Phase 1 migration revoked PUBLIC/anon and granted
-- SELECT to authenticated, but did not remove authenticated's default
-- write privileges. Referral tables are read-only for clients/admins via
-- RLS SELECT policies; all writes go through SECURITY DEFINER RPCs.
-- Idempotent and safe to rerun.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.referral_codes,
     public.referral_attributions,
     public.referral_ledger,
     public.referral_offers
  FROM authenticated;

REVOKE ALL
  ON public.referral_codes,
     public.referral_attributions,
     public.referral_ledger,
     public.referral_offers
  FROM PUBLIC, anon;

GRANT SELECT
  ON public.referral_codes,
     public.referral_attributions,
     public.referral_ledger,
     public.referral_offers
  TO authenticated;
