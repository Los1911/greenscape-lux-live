import { describe, expect, it } from 'vitest';
import {
  REFERRAL_TERMS,
  availableCreditCents,
  formatCents,
  isCreditExpired,
  issuanceIdempotencyKey,
  maxRedeemableCents,
  normalizeReferralCode,
  planRedemption,
  redemptionIdempotencyKey,
  referralLinkPath,
  referralProgressPercent,
} from './referralRewards';

describe('referralRewards V1 terms', () => {
  it('locks approved economics', () => {
    expect(REFERRAL_TERMS).toEqual({
      referrerPoints: 500,
      referrerCreditCents: 500,
      qualifyingSpendCents: 10000,
      newClientPoints: 300,
      newClientSecondServiceCents: 300,
      redemptionCapPercent: 10,
      creditExpiryMonths: 12,
    });
  });

  it('normalizes stable codes and builds signup links', () => {
    expect(normalizeReferralCode(' gsl-ab12 ')).toBe('GSL-AB12');
    expect(normalizeReferralCode('!!')).toBeNull();
    expect(referralLinkPath('GSL-AB12')).toBe('/portal-login?mode=signup&ref=GSL-AB12');
  });

  it('tracks progress toward $100 without exceeding 100 percent', () => {
    expect(referralProgressPercent(0)).toBe(0);
    expect(referralProgressPercent(6500)).toBe(65);
    expect(referralProgressPercent(15000)).toBe(100);
  });

  it('caps future redemption at 10 percent and available balance', () => {
    expect(maxRedeemableCents(6500, 500)).toBe(500);
    expect(maxRedeemableCents(4000, 500)).toBe(400);
    expect(maxRedeemableCents(10000, 250)).toBe(250);
    expect(formatCents(500)).toBe('$5.00');
  });
});

describe('referralRewards Phase 2', () => {
  const future = '2028-01-01T00:00:00.000Z';
  const past = '2026-01-01T00:00:00.000Z';
  const now = new Date('2027-01-02T00:00:00.000Z');
  const lot = (cents: number, expires: string | null, at: string) => ({
    credit_cents_delta: cents,
    expires_at: expires,
    created_at: at,
  });

  it('issues exactly one credit per qualified attribution, keyed once', () => {
    expect(issuanceIdempotencyKey('user-7')).toBe('referrer_credit:user-7');
    expect(issuanceIdempotencyKey('user-7')).toBe(issuanceIdempotencyKey('user-7'));
    expect(REFERRAL_TERMS.referrerCreditCents).toBe(500);
    expect(REFERRAL_TERMS.referrerPoints).toBe(500);
  });

  it('counts issued credit as available while unexpired', () => {
    const entries = [lot(500, future, '2027-01-01T00:00:00.000Z')];
    expect(availableCreditCents(entries, now)).toBe(500);
  });

  it('blocks redemption of expired credit', () => {
    const entries = [lot(500, past, '2026-01-01T00:00:00.000Z')];
    expect(isCreditExpired(past, now)).toBe(true);
    expect(availableCreditCents(entries, now)).toBe(0);
    expect(planRedemption({ jobPriceCents: 10000, availableCents: availableCreditCents(entries, now), payoutBaseCents: 8500 }).appliedCents).toBe(0);
  });

  it('caps redemption at 10 percent of the job price', () => {
    const plan = planRedemption({ jobPriceCents: 4000, availableCents: 500, payoutBaseCents: 3400 });
    expect(plan.capCents).toBe(400);
    expect(plan.appliedCents).toBe(400);
    expect(plan.capped).toBe(true);
    expect(plan.clientDueCents).toBe(3600);
  });

  it('never lets the client due fall below zero', () => {
    const plan = planRedemption({ jobPriceCents: 300, availableCents: 5000, payoutBaseCents: 255 });
    expect(plan.appliedCents).toBe(30);
    expect(plan.clientDueCents).toBe(270);
  });

  it('leaves the operator payout base unchanged by redemption', () => {
    const plan = planRedemption({ jobPriceCents: 4000, availableCents: 500, payoutBaseCents: 3400 });
    expect(plan.payoutBaseCents).toBe(3400);
  });

  it('refuses a double spend because spent lots no longer count', () => {
    const entries = [
      lot(500, future, '2027-01-01T00:00:00.000Z'),
      lot(-400, null, '2027-01-01T01:00:00.000Z'),
    ];
    expect(availableCreditCents(entries, now)).toBe(100);
    const second = planRedemption({
      jobPriceCents: 4000,
      availableCents: availableCreditCents(entries, now),
      requestedCents: 400,
      payoutBaseCents: 3400,
    });
    expect(second.appliedCents).toBe(100);
    expect(redemptionIdempotencyKey('job-9')).toBe('credit_redeem:job-9');
  });

  it('gives import sourced clients no issuance and no availability', () => {
    expect(availableCreditCents([], now)).toBe(0);
    expect(planRedemption({ jobPriceCents: 10000, availableCents: 0, payoutBaseCents: 8500 }).appliedCents).toBe(0);
  });

  it('allocates spends against the earliest lots first', () => {
    const entries = [
      lot(500, past, '2026-01-01T00:00:00.000Z'),
      lot(500, future, '2026-06-01T00:00:00.000Z'),
      lot(-500, null, '2026-07-01T00:00:00.000Z'),
    ];
    expect(availableCreditCents(entries, now)).toBe(500);
  });
});
