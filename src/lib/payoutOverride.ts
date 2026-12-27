/**
 * Brad-only payout override — shared constants and helpers (Dec 26, 2026).
 *
 * The override is a manual-settlement bridge for Brad Green while his Stripe
 * Connect payouts are not enabled. It is pinned three ways:
 *   1. DB CHECK constraint (landscapers_payout_override_brad_only) — the flag
 *      can only be true on Brad's landscaper record id.
 *   2. Email identity checks in onboardingChecklist.ts / dispatchReadiness.ts
 *      and public.gsl_dispatch_blockers.
 *   3. Admin UI renders the control only for this record.
 * Jobs completed under an active override are recorded in
 * payout_override_ledger and must NEVER be released via Stripe Connect.
 */
import { PAYOUT_OVERRIDE_ELIGIBLE_EMAIL } from '@/lib/onboardingChecklist';

export { PAYOUT_OVERRIDE_ELIGIBLE_EMAIL };

/** Brad Green's landscapers.id — the only record the override may attach to. */
export const PAYOUT_OVERRIDE_LANDSCAPER_ID = '91890b1f-e6ec-4124-85fd-10ce7509ab04';

/** The override window: activation + 30 days (Carlos, Dec 26, 2026). */
export const PAYOUT_OVERRIDE_DURATION_DAYS = 30;

export interface PayoutOverrideRecord {
  email?: string | null;
  payout_override?: boolean | null;
  payout_override_expires_at?: string | null;
}

/** True when the record is Brad's, the flag is on, and the expiry is future. */
export function isPayoutOverrideActive(
  rec: PayoutOverrideRecord | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!rec) return false;
  if (String(rec.email || '').trim().toLowerCase() !== PAYOUT_OVERRIDE_ELIGIBLE_EMAIL) return false;
  if (rec.payout_override !== true) return false;
  if (!rec.payout_override_expires_at) return false;
  const expiry = new Date(rec.payout_override_expires_at).getTime();
  return Number.isFinite(expiry) && expiry > now.getTime();
}

/** The flag is on for Brad's record but the window has closed. */
export function isPayoutOverrideExpired(
  rec: PayoutOverrideRecord | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!rec) return false;
  if (String(rec.email || '').trim().toLowerCase() !== PAYOUT_OVERRIDE_ELIGIBLE_EMAIL) return false;
  if (rec.payout_override !== true) return false;
  return !isPayoutOverrideActive(rec, now);
}

/** Expiry timestamp for a fresh activation: activation + 30 days (ISO). */
export function payoutOverrideExpiryFromActivation(from: Date = new Date()): string {
  return new Date(from.getTime() + PAYOUT_OVERRIDE_DURATION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}
