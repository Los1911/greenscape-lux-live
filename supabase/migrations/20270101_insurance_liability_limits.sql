-- Insurance general liability limits on the landscaper record (Jan 1, 2027).
-- Step 1 of the Marketplace Workflow Blueprint build; STATE_MACHINE_DESIGN.md
-- Section 7, item b: the dispatch gate and the onboarding checklist today
-- check only insurance presence and expiry (insurance_file,
-- insurance_verified, insurance_expiration / insurance_expiry_date, from
-- 001_core_tables.sql and 20261215_vendor_trades.sql). No migration in this
-- tree records the policy LIMITS, so "verified" cannot yet mean the
-- Blueprint's $1M per occurrence / $2M aggregate requirement.
--
-- This migration only ADDS the fields that record the limits. It does not
-- change the dispatch gate, the approval trigger, or any checklist: whether
-- and how the gate enforces a minimum limit is a separate decision.
--
-- Money convention: integer cents, matching the tree's newer money fields
-- (referral_rewards_v1_phase1: referral_net_service_charge_cents,
-- credit_cents_delta, amount_cents). $1,000,000 is stored as 100000000 and
-- $2,000,000 as 200000000; no floating point, no rounding ambiguity.
--
-- Additive only. Rerunnable. No existing migration edited. No data changes.

ALTER TABLE public.landscapers
  ADD COLUMN IF NOT EXISTS insurance_gl_per_occurrence_cents integer,
  ADD COLUMN IF NOT EXISTS insurance_gl_aggregate_cents integer;

-- Non-negative limits only. Dropped and re-added so the migration stays
-- rerunnable if the constraint already exists.
ALTER TABLE public.landscapers
  DROP CONSTRAINT IF EXISTS landscapers_insurance_gl_limits_nonnegative;
ALTER TABLE public.landscapers
  ADD CONSTRAINT landscapers_insurance_gl_limits_nonnegative
  CHECK ((insurance_gl_per_occurrence_cents IS NULL OR insurance_gl_per_occurrence_cents >= 0)
         AND (insurance_gl_aggregate_cents IS NULL OR insurance_gl_aggregate_cents >= 0));

COMMENT ON COLUMN public.landscapers.insurance_gl_per_occurrence_cents IS
  'General liability limit per occurrence, in integer cents, as shown on the operator''s certificate of insurance. Blueprint requirement is $1M per occurrence (100000000). Recorded Jan 1, 2027; not yet enforced by the dispatch gate.';
COMMENT ON COLUMN public.landscapers.insurance_gl_aggregate_cents IS
  'General liability general aggregate limit, in integer cents, as shown on the operator''s certificate of insurance. Blueprint requirement is $2M aggregate (200000000). Recorded Jan 1, 2027; not yet enforced by the dispatch gate.';
