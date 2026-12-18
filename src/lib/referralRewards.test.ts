import { describe, expect, it } from 'vitest';
import {
  REFERRAL_TERMS,
  formatCents,
  maxRedeemableCents,
  normalizeReferralCode,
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
