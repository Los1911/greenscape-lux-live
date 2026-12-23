-- GreenScape Lux: nationwide waitlist capture (Dec 23, 2026)
-- STATUS: PREPARED ONLY. NOT APPLIED to production.
-- Applying this migration is a production change and needs Carlos's
-- explicit approval (PR feat/nationwide-waitlist-dec23).
--
-- Why this exists: the live public.expansion_waitlist table (verified
-- Dec 23, 2026 via information_schema) has columns
--   id, email, zip_code, full_name, phone, service_interests,
--   created_at, notified, notified_at, converted_at, area_activated_at
-- and RLS enabled with a single policy (service_full_access, ALL,
-- service_role). There is no public insert policy, so the existing
-- ExpansionWaitlistForm cannot save a row for an anonymous visitor,
-- and there are no city / state / lane columns for the nationwide
-- two-lane waitlist (homeowners, operators).
--
-- What this does, additive only, no existing column or row changed:
-- 1. Adds nullable city, state, lane columns. lane is constrained to
--    'homeowner' or 'operator' when present.
-- 2. Adds an INSERT-only policy for anon and authenticated visitors.
--    No SELECT / UPDATE / DELETE is granted to the public, so the
--    waitlist cannot be read or scraped through the API. Admin reads
--    keep flowing through the existing service_role policy and the
--    admin waitlist manager.
-- 3. Adds a zip_code index for the admin per-ZIP stats view.
--
-- Charlotte stays the only city GreenScape Lux sells in. This table is
-- interest capture only: joining is not a booking and promises no
-- service date.

ALTER TABLE public.expansion_waitlist
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS lane text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'expansion_waitlist_lane_check'
      AND conrelid = 'public.expansion_waitlist'::regclass
  ) THEN
    ALTER TABLE public.expansion_waitlist
      ADD CONSTRAINT expansion_waitlist_lane_check
      CHECK (lane IS NULL OR lane IN ('homeowner', 'operator'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS expansion_waitlist_zip_code_idx
  ON public.expansion_waitlist (zip_code);

DROP POLICY IF EXISTS waitlist_public_insert ON public.expansion_waitlist;
CREATE POLICY waitlist_public_insert
  ON public.expansion_waitlist
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

-- Rollback (manual, only if Carlos approves):
--   DROP POLICY IF EXISTS waitlist_public_insert ON public.expansion_waitlist;
--   ALTER TABLE public.expansion_waitlist
--     DROP CONSTRAINT IF EXISTS expansion_waitlist_lane_check,
--     DROP COLUMN IF EXISTS lane,
--     DROP COLUMN IF EXISTS state,
--     DROP COLUMN IF EXISTS city;
--   DROP INDEX IF EXISTS public.expansion_waitlist_zip_code_idx;
