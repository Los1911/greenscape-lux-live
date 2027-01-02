import { describe, expect, it } from 'vitest';
import {
  clientDueCents,
  computeServiceCredit,
  payoutOnFullPriceCents,
  serviceCreditLines,
} from './serviceCredit';

describe('service credit (queue item 16)', () => {
  it('percentage math: 30 percent off a 100 dollar price', () => {
    expect(computeServiceCredit(10000, 30)).toEqual({
      percent: 30,
      fullPriceCents: 10000,
      creditCents: 3000,
      clientDueCents: 7000,
    });
  });

  it('percentage math: credit plus due always equals the full price, with rounding', () => {
    const amounts = computeServiceCredit(9999, 33);
    expect(amounts.creditCents).toBe(3300);
    expect(amounts.clientDueCents).toBe(6699);
    expect(amounts.creditCents + amounts.clientDueCents).toBe(9999);
  });

  it('percentage math: 100 percent means the client pays nothing', () => {
    expect(computeServiceCredit(8500, 100).clientDueCents).toBe(0);
    expect(clientDueCents(8500, 100)).toBe(0);
  });

  it('percentage math: out of range percentages clamp to 0 to 100', () => {
    expect(computeServiceCredit(10000, 140).percent).toBe(100);
    expect(computeServiceCredit(10000, -5).percent).toBe(0);
    expect(computeServiceCredit(10000, null).percent).toBe(0);
  });

  it('payout is computed on the full amount, never on the reduced amount', () => {
    // A 30 percent credit on 100 dollars: the client pays 70, and the
    // operator payout still derives from the full 100 at 85 percent.
    expect(payoutOnFullPriceCents(10000, null)).toBe(8500);
    expect(payoutOnFullPriceCents(10000, 0.85)).toBe(8500);
    expect(payoutOnFullPriceCents(10000, 0.95)).toBe(9500);
    expect(payoutOnFullPriceCents(10000, 0.85)).not.toBe(
      payoutOnFullPriceCents(clientDueCents(10000, 30), 0.85),
    );
  });

  it('credit lines render only when a percentage is set', () => {
    const lines = serviceCreditLines({ fullPriceCents: 10000, percent: 30 });
    expect(lines).toEqual([
      { label: 'Price', cents: 10000, kind: 'full' },
      { label: 'Service credit, 30 percent off', cents: 3000, kind: 'credit' },
      { label: 'Amount you pay', cents: 7000, kind: 'due' },
    ]);
  });

  it('zero percentage renders exactly as today: no lines at all', () => {
    expect(serviceCreditLines({ fullPriceCents: 10000, percent: 0 })).toBeNull();
    expect(serviceCreditLines({ fullPriceCents: 10000, percent: null })).toBeNull();
    expect(serviceCreditLines({ fullPriceCents: 10000, percent: undefined })).toBeNull();
    expect(clientDueCents(10000, 0)).toBe(10000);
  });
});
