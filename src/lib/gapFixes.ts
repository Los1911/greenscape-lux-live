/**
 * Pure mirrors of the Jan 3, 2027 gap fix migration rules.
 * SQL is the authority. These helpers mirror it one for one for tests
 * and for client side previews.
 */

export const GAP_FIX_DEFAULTS = {
  inside48RetentionPercent: 25,
  repeatFlagThreshold: 3,
  dailyDefaultWhenWeeklyMissing: 8,
  dailyWeeklyDivisor: 5,
} as const;

export function cancellationOutcome(input: {
  paidAmountCents: number;
  scheduledAt: Date | null;
  now: Date;
  materialsCents?: number;
}): {
  timingBucket: 'over_48h' | 'inside_48h';
  refundDueCents: number;
  retentionCents: number;
  outcomeStatus: 'pending_carlos';
} {
  const paid = Math.max(0, Math.floor(input.paidAmountCents || 0));
  const materials = Math.max(0, Math.floor(input.materialsCents || 0));
  const inside =
    input.scheduledAt !== null &&
    input.scheduledAt.getTime() <= input.now.getTime() + 48 * 3600 * 1000;
  const retention = inside
    ? Math.floor((paid * GAP_FIX_DEFAULTS.inside48RetentionPercent) / 100)
    : 0;
  return {
    timingBucket: inside ? 'inside_48h' : 'over_48h',
    refundDueCents: Math.max(0, paid - retention - materials),
    retentionCents: retention,
    outcomeStatus: 'pending_carlos',
  };
}

export function recomputePayoutCents(input: {
  newPriceCents: number;
  payoutRatio: number | null;
  currentPayoutCents: number | null;
}): number | null {
  if (input.payoutRatio === null) return input.currentPayoutCents;
  const next = Math.round(input.newPriceCents * input.payoutRatio);
  return Math.min(next, Math.max(0, input.newPriceCents));
}

export function qualifyingSpendCents(input: {
  paidAmountCents: number | null;
  priceCents: number;
  refundedAmountCents?: number;
  netServiceChargeCents?: number | null;
  taxCents?: number;
  tipCents?: number;
  materialsCents?: number;
  passThroughCents?: number;
}): number {
  if (input.netServiceChargeCents != null) {
    return Math.max(0, input.netServiceChargeCents);
  }
  const base = input.paidAmountCents ?? Math.round(input.priceCents || 0);
  return Math.max(
    0,
    base -
      (input.taxCents || 0) -
      (input.tipCents || 0) -
      (input.materialsCents || 0) -
      (input.passThroughCents || 0) -
      (input.refundedAmountCents || 0),
  );
}

export function reversalPlan(input: {
  issuedCents: number;
  availableCents: number;
  priorReversedCents?: number;
}): { unspentReversalCents: number; spentDebtCents: number } {
  const issued = Math.max(0, input.issuedCents || 0);
  const prior = Math.max(0, input.priorReversedCents || 0);
  const remaining = Math.max(0, issued - prior);
  const unspent = Math.min(Math.max(0, input.availableCents || 0), remaining);
  return {
    unspentReversalCents: unspent,
    spentDebtCents: remaining - unspent,
  };
}

export function restoredCreditSpendable(expiresAt: Date | null, now: Date): boolean {
  return expiresAt === null || expiresAt.getTime() > now.getTime();
}

export function dailyLimit(input: {
  dailyCapacity: number | null;
  weeklyCapacity: number | null;
}): number {
  if (input.dailyCapacity != null) return input.dailyCapacity;
  if (input.weeklyCapacity != null && input.weeklyCapacity > 0) {
    return Math.max(1, Math.ceil(input.weeklyCapacity / GAP_FIX_DEFAULTS.dailyWeeklyDivisor));
  }
  return GAP_FIX_DEFAULTS.dailyDefaultWhenWeeklyMissing;
}

export function dailyOfferAllowed(input: {
  dailyLoad: number;
  dailyCapacity: number | null;
  weeklyCapacity: number | null;
}): boolean {
  return input.dailyLoad < dailyLimit(input);
}

export function patternFlagged(count: number): boolean {
  return count >= GAP_FIX_DEFAULTS.repeatFlagThreshold;
}
