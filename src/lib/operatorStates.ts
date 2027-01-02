/**
 * ============================================================================
 * OPERATOR STATES — STEP 1 OF THE MARKETPLACE WORKFLOW BUILD (Jan 1, 2027)
 * ============================================================================
 *
 * Design note: ~/workspace/greenscape-lux/build-step1/STATE_MACHINE_DESIGN.md
 * Blueprint: Marketplace Workflow Blueprint, Section 03 (operator lifecycle)
 * and Section 14 (build order, step: "Promote operator readiness into app
 * states").
 *
 * The Blueprint names three operator states — seated, verified, dispatch
 * ready — with two boundaries: a conversation (seating) and verification
 * (the only boundary that unlocks work and money).
 *
 * This module is the pure, testable definition of those states. It does NOT
 * introduce a stored column yet: the state is DERIVED from the same facts
 * the dispatch gate already reads, so the state can never disagree with the
 * gate. A stored `operator_state` column, if ever added, must be written by
 * the system from this derivation, never flipped by hand.
 *
 * Key separation this file enforces:
 *  - `verified` is a FACT layer: agreement accepted, insurance verified and
 *    unexpired, Stripe payouts live. The payout override NEVER makes an
 *    operator verified.
 *  - `dispatch_ready` is a POLICY result: verified facts plus admin
 *    approval, coverage, capacity and availability, i.e. zero dispatch
 *    blockers. The one sanctioned exception is the payout override: while
 *    it is active, an operator who is unverified ONLY on the Stripe item
 *    is dispatch ready with settlement mode 'manual_override' and a hard
 *    expiry. When the expiry passes, the derivation drops him back with no
 *    human action — that is the override as a state with an expiry,
 *    replacing the manual flip.
 *  - Settlement mode is reported alongside the state so the override can
 *    never hide inside a plain "ready": consumers must surface it.
 *
 * Job states are NOT redefined here. The canonical job lifecycle already
 * lives in src/constants/jobStatus.ts and src/lib/jobLifecycleContract.ts;
 * this file re-exports those types for callers that need both machines.
 * ============================================================================
 */

import { dispatchBlockers, type DispatchCandidate } from '@/lib/dispatchReadiness';
import { isPayoutOverrideActive } from '@/lib/payoutOverride';

export type { JobStatus } from '@/constants/jobStatus';
export { JOB_STATUS_VALUES } from '@/constants/jobStatus';
export { ALLOWED_TRANSITIONS as JOB_ALLOWED_TRANSITIONS } from '@/lib/jobLifecycleContract';

// ---------------------------------------------------------------------------
// 1. OPERATOR STATES
// ---------------------------------------------------------------------------

export const OPERATOR_STATES = ['seated', 'verified', 'dispatch_ready'] as const;

export type OperatorState = (typeof OPERATOR_STATES)[number];

export function isOperatorState(value: unknown): value is OperatorState {
  return typeof value === 'string' && (OPERATOR_STATES as readonly string[]).includes(value);
}

/** How a dispatch-ready operator gets paid. 'none' = cannot be paid yet. */
export type SettlementMode = 'stripe' | 'manual_override' | 'none';

// ---------------------------------------------------------------------------
// 2. INPUT — the facts the derivation reads
// ---------------------------------------------------------------------------

export interface OperatorStateInput extends DispatchCandidate {
  /** Identity and basics on record (name, trade, equipment, crew). */
  basics_on_record?: boolean | null;
  /** Insurance verified by an admin (not merely uploaded). */
  insurance_verified?: boolean | null;
}

// ---------------------------------------------------------------------------
// 3. DERIVATION
// ---------------------------------------------------------------------------

export interface OperatorStateResult {
  state: OperatorState;
  /** True only when agreement + verified insurance + live Stripe payouts
   *  are ALL on record. The override never sets this. */
  verified: boolean;
  /** The verification items still missing, in plain gate language. */
  missing_verification: string[];
  settlement_mode: SettlementMode;
  /** Dispatch blockers from the canonical gate computation. Empty when
   *  state is 'dispatch_ready'. */
  blockers: string[];
  /** Set only when settlement_mode is 'manual_override'. */
  override_expires_at: string | null;
}

const notExpired = (d?: string | null) => !d || new Date(d).getTime() >= Date.now();

/**
 * Derive an operator's state from his record. Pure: pass `now` in tests.
 *
 * Transition rules (Blueprint Section 03):
 *  seated -> verified        when agreement, verified insurance, and live
 *                            Stripe payouts are all on record.
 *  verified -> dispatch_ready when, in addition, the gate reports zero
 *                            blockers (approved, coverage, capacity,
 *                            availability, license for regulated trades).
 *  seated -> dispatch_ready  ONLY via an active payout override, and only
 *                            when the Stripe item is the sole verification
 *                            gap; the result carries settlement_mode
 *                            'manual_override' and the expiry.
 *  dispatch_ready -> seated  automatically when the override expires and
 *                            Stripe payouts are still not live (the Stripe
 *                            blocker returns), or when any other blocker
 *                            appears (capacity full, insurance lapses,
 *                            unavailable). No manual flip in either
 *                            direction.
 */
export function deriveOperatorState(
  input: OperatorStateInput,
  now: Date = new Date(),
): OperatorStateResult {
  let blockers = dispatchBlockers(input);

  // ── Verification facts (override never counts) ──────────────────────────
  const missing: string[] = [];
  if (!(input.agreement_accepted || input.terms_accepted_at)) missing.push('vendor agreement missing');
  const payoutsLive = !!(input.stripe_payouts_enabled || input.connect_payouts_enabled);
  if (!payoutsLive) missing.push('Stripe payouts not ready');
  const insuranceOk =
    !!input.insurance_verified && notExpired(input.insurance_expiration || input.insurance_expiry_date);
  if (!insuranceOk) missing.push('insurance not on file');
  const verified = missing.length === 0;

  // ── Override: a time-boxed settlement state, not a verification ─────────
  const overrideActive = isPayoutOverrideActive(
    {
      email: input.record_email,
      payout_override: input.payout_override,
      payout_override_expires_at: input.payout_override_expires_at,
    },
    now,
  );
  const overrideExpiresAt = overrideActive ? input.payout_override_expires_at ?? null : null;

  // dispatchBlockers reads the wall clock for the override; reconcile its
  // Stripe item against the `now` this derivation was asked to use, so the
  // result is a pure function of (input, now).
  const stripeBlockerApplies = !payoutsLive && !overrideActive;
  if (stripeBlockerApplies && !blockers.includes('Stripe payouts not ready')) {
    blockers = [...blockers, 'Stripe payouts not ready'];
  }
  if (!stripeBlockerApplies && blockers.includes('Stripe payouts not ready')) {
    blockers = blockers.filter((b) => b !== 'Stripe payouts not ready');
  }

  const settlement_mode: SettlementMode = payoutsLive
    ? 'stripe'
    : overrideActive
      ? 'manual_override'
      : 'none';

  // ── State ────────────────────────────────────────────────────────────────
  // Dispatch ready is the policy result: zero blockers. dispatchBlockers
  // already encodes the override exception for the Stripe item only, and
  // the item-10 agreement parity (acceptance row OR terms_accepted_at).
  const state: OperatorState = blockers.length === 0 ? 'dispatch_ready' : verified ? 'verified' : 'seated';

  return {
    state,
    verified,
    missing_verification: missing,
    settlement_mode,
    blockers,
    override_expires_at: overrideExpiresAt,
  };
}

/** Display labels for the derived states (admin surfaces, step 3). */
export const OPERATOR_STATE_LABELS: Record<OperatorState, string> = {
  seated: 'Seated',
  verified: 'Verified',
  dispatch_ready: 'Dispatch ready',
};

/**
 * One-line state summary for admin surfaces: the state label, plus the
 * settlement mode and override expiry whenever the operator is being
 * carried by the payout override. The override must never hide inside a
 * plain "Dispatch ready" — that is why manual_override is always spelled
 * out here, while the normal 'stripe' settlement is left implicit.
 */
export function operatorStateSummary(
  result: Pick<OperatorStateResult, 'state' | 'settlement_mode' | 'override_expires_at'>,
): string {
  const parts = [OPERATOR_STATE_LABELS[result.state]];
  if (result.settlement_mode === 'manual_override') {
    parts.push('settlement: manual override');
    if (result.override_expires_at) {
      parts.push(`override expires ${result.override_expires_at.slice(0, 10)}`);
    }
  }
  return parts.join(' · ');
}

/** Bench counting rule (Blueprint Sections 01/03): count per trade, and an
 *  operator counts only in a trade he actually carries. */
export function countDispatchReadyByTrade(
  operators: Array<{ state: OperatorState; trades?: string[] | null }>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const op of operators) {
    if (op.state !== 'dispatch_ready') continue;
    for (const t of op.trades || []) {
      const key = String(t).toLowerCase();
      counts[key] = (counts[key] || 0) + 1;
    }
  }
  return counts;
}
