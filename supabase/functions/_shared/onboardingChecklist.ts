// ─────────────────────────────────────────────────────────────────────────────
// Operator onboarding checklist — REAL, state-driven, single source of truth.
// Dec 26, 2026 (Carlos: "make it a real check list").
//
// Every item is COMPUTED from the operator's live record at the moment of
// use — dashboard render or drip-email send. Nothing here is static copy:
// the same pure function feeds the landscaper dashboard card
// (src/components/landscaper/OnboardingChecklistCard.tsx) and the
// onboarding-checklist-email Edge Function, which carries a verbatim copy
// of this file at supabase/functions/_shared/onboardingChecklist.ts.
// KEEP THE TWO COPIES IN SYNC — the logic must never diverge.
//
// "Checklist complete" means the operator's paperwork is complete. Admin
// approval is a separate step and is NOT part of this computation; copy
// that mentions readiness must say approval is separate.
// ─────────────────────────────────────────────────────────────────────────────

export const CURRENT_VENDOR_AGREEMENT_VERSION = '2026-12-15-v1';

// ── Brad-only payout override (Dec 26, 2026, approved by Carlos) ────────────
// A manual-settlement bridge for ONE operator: while the override is active
// and unexpired, the Stripe-payouts item below counts as satisfied and jobs
// are settled outside Stripe Connect (see payout_override_ledger). The flag
// lives on the landscaper record and a DB CHECK constraint pins it to
// Brad's record id; this email check is the second, fail-safe gate — a
// record whose email is not Brad's can never satisfy the item via override,
// even if the flag were somehow set. Keep in sync with
// src/lib/dispatchReadiness.ts and public.gsl_dispatch_blockers.
export const PAYOUT_OVERRIDE_ELIGIBLE_EMAIL = 'begreenlawnmaintenance@gmail.com';

export interface PayoutOverrideInput {
  /** landscapers.email of the record being evaluated. */
  recordEmail?: string | null;
  /** landscapers.payout_override. */
  payoutOverride?: boolean | null;
  /** landscapers.payout_override_expires_at (ISO timestamp). */
  payoutOverrideExpiresAt?: string | null;
}

/** True only for the eligible record, flag on, expiry strictly in the future. */
export function isPayoutOverrideActive(input: PayoutOverrideInput, now: Date = new Date()): boolean {
  const email = String(input.recordEmail || '').trim().toLowerCase();
  if (email !== PAYOUT_OVERRIDE_ELIGIBLE_EMAIL) return false;
  if (input.payoutOverride !== true) return false;
  if (!input.payoutOverrideExpiresAt) return false;
  const expiry = new Date(input.payoutOverrideExpiresAt).getTime();
  return Number.isFinite(expiry) && expiry > now.getTime();
}

/** The eligible record carries the flag but it no longer counts (expired). */
export function isPayoutOverrideExpired(input: PayoutOverrideInput, now: Date = new Date()): boolean {
  const email = String(input.recordEmail || '').trim().toLowerCase();
  if (email !== PAYOUT_OVERRIDE_ELIGIBLE_EMAIL) return false;
  if (input.payoutOverride !== true) return false;
  return !isPayoutOverrideActive(input, now);
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'Jan 25, 2027' from an ISO timestamp, computed in UTC so it never drifts. */
export function formatOverrideDate(iso: string): string {
  const d = new Date(iso);
  return `${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export interface OnboardingChecklistInput extends PayoutOverrideInput {
  /** landscapers.terms_accepted_at (may lag the acceptance row; either counts). */
  termsAcceptedAt?: string | null;
  /** A vendor_terms_acceptances row exists for the current agreement version. */
  hasAgreementAcceptance?: boolean | null;
  /** Synced Stripe state on the landscaper record — payouts actually enabled. */
  stripePayoutsEnabled?: boolean | null;
  connectPayoutsEnabled?: boolean | null;
  /** A Stripe Connect account exists (setup started), even if not enabled. */
  stripeConnectId?: string | null;
  stripeDetailsSubmitted?: boolean | null;
  connectDetailsSubmitted?: boolean | null;
  insuranceFile?: string | null;
  insuranceVerified?: boolean | null;
  /** insurance_expiration, falling back to insurance_expiry_date. 'YYYY-MM-DD' or ISO. */
  insuranceExpiration?: string | null;
  /** landscapers.service_zip_codes free text (comma/space separated). */
  serviceZipCodes?: string | null;
  /** ZIPs from landscaper_work_areas / landscapers_service_areas rows. */
  workAreaZips?: string[] | null;
  specialties?: string[] | null;
  weeklyCapacity?: number | null;
}

export type OnboardingChecklistItemKey =
  | 'agreement'
  | 'stripe'
  | 'insurance'
  | 'areas'
  | 'trades'
  | 'capacity';

export interface OnboardingChecklistItem {
  key: OnboardingChecklistItemKey;
  label: string;
  done: boolean;
  /** One-line reason the item is incomplete. Null when done. */
  reason: string | null;
  /** Short status line when done (e.g. "5 jobs per week"). Null when not done. */
  detail: string | null;
  /** Dashboard path that completes this item (wizard step deep link). */
  href: string;
  /** True when the item is satisfied by the Brad-only payout override
   *  (manual settlement) rather than by the real underlying state. */
  viaOverride?: boolean;
}

export interface OnboardingChecklist {
  items: OnboardingChecklistItem[];
  doneCount: number;
  totalCount: number;
  complete: boolean;
}

const PROFILE = '/landscaper-dashboard/profile';

function zipSet(input: OnboardingChecklistInput): Set<string> {
  const zips = new Set<string>();
  const text = (input.serviceZipCodes || '').toString();
  for (const token of text.split(/[\s,;]+/)) {
    const m = token.trim().match(/^\d{5}/);
    if (m) zips.add(m[0]);
  }
  for (const z of input.workAreaZips || []) {
    const m = String(z || '').trim().match(/^\d{5}/);
    if (m) zips.add(m[0]);
  }
  return zips;
}

function dateOnly(value: string): string {
  // 'YYYY-MM-DD' from a date column, or the date part of an ISO timestamp.
  return value.slice(0, 10);
}

export function computeOnboardingChecklist(
  input: OnboardingChecklistInput,
  now: Date = new Date(),
): OnboardingChecklist {
  const items: OnboardingChecklistItem[] = [];

  // ── 1. Vendor agreement ──────────────────────────────────────────────────
  const agreementDone = !!input.termsAcceptedAt || !!input.hasAgreementAcceptance;
  items.push({
    key: 'agreement',
    label: 'Vendor agreement accepted',
    done: agreementDone,
    reason: agreementDone ? null : 'Accept the vendor agreement to finish your setup',
    detail: agreementDone ? 'Accepted' : null,
    href: `${PROFILE}?setup=7`,
  });

  // ── 2. Stripe payouts ────────────────────────────────────────────────────
  // Satisfied by real enabled payouts, or — for Brad's record only — by an
  // active, unexpired payout override (manual settlement). The override
  // changes NOTHING else on this checklist: capacity and every other item
  // are computed exactly as before.
  const payoutsEnabled = !!input.stripePayoutsEnabled || !!input.connectPayoutsEnabled;
  const detailsSubmitted = !!input.stripeDetailsSubmitted || !!input.connectDetailsSubmitted;
  const overrideActive = !payoutsEnabled && isPayoutOverrideActive(input, now);
  const overrideExpired = !payoutsEnabled && !overrideActive && isPayoutOverrideExpired(input, now);
  let stripeReason: string | null = null;
  if (!payoutsEnabled && !overrideActive) {
    if (overrideExpired) stripeReason = 'Your payout override has expired — finish your Stripe setup to switch to automatic payouts';
    else if (!input.stripeConnectId) stripeReason = 'Connect Stripe so you can get paid';
    else if (detailsSubmitted) stripeReason = 'Stripe is reviewing your information — payouts are not enabled yet';
    else stripeReason = 'Finish your Stripe setup — payouts are not enabled yet';
  }
  items.push({
    key: 'stripe',
    label: 'Stripe payouts enabled',
    done: payoutsEnabled || overrideActive,
    reason: stripeReason,
    detail: payoutsEnabled
      ? 'Payouts enabled'
      : overrideActive
        ? `Manual settlement until ${formatOverrideDate(String(input.payoutOverrideExpiresAt))} — finish Stripe payouts to switch to automatic payouts`
        : null,
    href: `${PROFILE}?setup=6`,
    viaOverride: overrideActive || undefined,
  });

  // ── 3. Insurance ─────────────────────────────────────────────────────────
  // Distinct incomplete states render distinctly: nothing on file, uploaded
  // but unverified, and expired are three different problems.
  const expiration = input.insuranceExpiration ? dateOnly(String(input.insuranceExpiration)) : null;
  const today = now.toISOString().slice(0, 10);
  const expired = !!expiration && expiration < today;
  const hasDoc = !!input.insuranceFile || !!input.insuranceVerified;
  let insuranceDone = false;
  let insuranceReason: string | null;
  let insuranceDetail: string | null = null;
  if (hasDoc && expired) {
    insuranceReason = `Insurance expired on ${expiration} — upload a current policy`;
  } else if (!hasDoc) {
    insuranceReason = 'No insurance on file yet';
  } else if (!input.insuranceVerified) {
    insuranceReason = 'Insurance uploaded — waiting on verification';
  } else {
    insuranceDone = true;
    insuranceReason = null;
    insuranceDetail = expiration ? `Verified — expires ${expiration}` : 'Verified';
  }
  items.push({
    key: 'insurance',
    label: 'Insurance on file and verified',
    done: insuranceDone,
    reason: insuranceReason,
    detail: insuranceDetail,
    href: `${PROFILE}?setup=5`,
  });

  // ── 4. Service areas ─────────────────────────────────────────────────────
  const zips = zipSet(input);
  items.push({
    key: 'areas',
    label: 'Service areas saved',
    done: zips.size > 0,
    reason: zips.size > 0 ? null : 'Add the ZIP codes you cover',
    detail: zips.size > 0 ? `${zips.size} ZIP code${zips.size === 1 ? '' : 's'} saved` : null,
    href: `${PROFILE}?setup=3`,
  });

  // ── 5. Trades ────────────────────────────────────────────────────────────
  const trades = (input.specialties || []).filter((s) => !!String(s || '').trim());
  items.push({
    key: 'trades',
    label: 'Trades saved',
    done: trades.length > 0,
    reason: trades.length > 0 ? null : 'Pick the trades you offer so jobs can route to you',
    detail: trades.length > 0 ? `${trades.length} trade${trades.length === 1 ? '' : 's'} saved` : null,
    href: `${PROFILE}?setup=3`,
  });

  // ── 6. Weekly capacity ───────────────────────────────────────────────────
  const capacity = Number(input.weeklyCapacity || 0);
  items.push({
    key: 'capacity',
    label: 'Weekly capacity set',
    done: capacity > 0,
    reason: capacity > 0 ? null : 'Set how many jobs you can take each week',
    detail: capacity > 0 ? `${capacity} job${capacity === 1 ? '' : 's'} per week` : null,
    href: `${PROFILE}?setup=3`,
  });

  const doneCount = items.filter((i) => i.done).length;
  return {
    items,
    doneCount,
    totalCount: items.length,
    complete: doneCount === items.length,
  };
}
