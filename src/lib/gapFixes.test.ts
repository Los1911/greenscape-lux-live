import { describe, expect, it } from 'vitest';
import {
  cancellationOutcome,
  dailyLimit,
  dailyOfferAllowed,
  patternFlagged,
  qualifyingSpendCents,
  recomputePayoutCents,
  restoredCreditSpendable,
  reversalPlan,
} from './gapFixes';

const now = new Date('2027-01-02T12:00:00Z');

describe('gap fixes', () => {
  it('cancellation over 48 hours refunds in full as pending_carlos', () => {
    expect(
      cancellationOutcome({
        paidAmountCents: 10000,
        scheduledAt: new Date('2027-01-10T09:00:00Z'),
        now,
      }),
    ).toEqual({
      timingBucket: 'over_48h',
      refundDueCents: 10000,
      retentionCents: 0,
      outcomeStatus: 'pending_carlos',
    });
  });

  it('cancellation inside 48 hours retains 25 percent', () => {
    const out = cancellationOutcome({
      paidAmountCents: 10000,
      scheduledAt: new Date('2027-01-03T09:00:00Z'),
      now,
    });
    expect(out.timingBucket).toBe('inside_48h');
    expect(out.retentionCents).toBe(2500);
    expect(out.refundDueCents).toBe(7500);
  });

  it('materials reduce the over 48 hour refund only', () => {
    const out = cancellationOutcome({
      paidAmountCents: 10000,
      scheduledAt: new Date('2027-01-10T09:00:00Z'),
      now,
      materialsCents: 1200,
    });
    expect(out.refundDueCents).toBe(8800);
  });

  it('payout recomputes from the locked ratio and never exceeds price', () => {
    expect(
      recomputePayoutCents({ newPriceCents: 6000, payoutRatio: 0.85, currentPayoutCents: 8500 }),
    ).toBe(5100);
    expect(
      recomputePayoutCents({ newPriceCents: 6000, payoutRatio: 1.4, currentPayoutCents: 8500 }),
    ).toBe(6000);
  });

  it('qualifying spend reads paid amounts and ignores a bare price edit', () => {
    expect(
      qualifyingSpendCents({ paidAmountCents: 6000, priceCents: 12000 }),
    ).toBe(6000);
    expect(
      qualifyingSpendCents({
        paidAmountCents: 12000,
        priceCents: 12000,
        refundedAmountCents: 12000,
      }),
    ).toBe(0);
  });

  it('reversal splits unspent reversal from spent debt', () => {
    expect(reversalPlan({ issuedCents: 500, availableCents: 500 })).toEqual({
      unspentReversalCents: 500,
      spentDebtCents: 0,
    });
    expect(reversalPlan({ issuedCents: 500, availableCents: 100 })).toEqual({
      unspentReversalCents: 100,
      spentDebtCents: 400,
    });
  });

  it('restored credit past expiry is not spendable', () => {
    expect(restoredCreditSpendable(new Date('2026-01-01T00:00:00Z'), now)).toBe(false);
    expect(restoredCreditSpendable(new Date('2028-01-01T00:00:00Z'), now)).toBe(true);
    expect(restoredCreditSpendable(null, now)).toBe(true);
  });

  it('daily limit uses the record, then weekly, then the default', () => {
    expect(dailyLimit({ dailyCapacity: 3, weeklyCapacity: 50 })).toBe(3);
    expect(dailyLimit({ dailyCapacity: null, weeklyCapacity: 50 })).toBe(10);
    expect(dailyLimit({ dailyCapacity: null, weeklyCapacity: null })).toBe(8);
    expect(dailyOfferAllowed({ dailyLoad: 10, dailyCapacity: null, weeklyCapacity: 50 })).toBe(false);
    expect(dailyOfferAllowed({ dailyLoad: 9, dailyCapacity: null, weeklyCapacity: 50 })).toBe(true);
  });

  it('pattern flag raises at three and not before', () => {
    expect(patternFlagged(2)).toBe(false);
    expect(patternFlagged(3)).toBe(true);
  });
});
