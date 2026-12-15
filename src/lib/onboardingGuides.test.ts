import { describe, it, expect } from 'vitest';
import { CLIENT_QUOTE_GUIDE, VENDOR_SETUP_GUIDE, shouldAutoShowGuide, stepsRemaining, guideStorageKey } from './onboardingGuides';

describe('onboardingGuides', () => {
  it('client guide covers the 4 quote steps with why + unlock', () => {
    expect(CLIENT_QUOTE_GUIDE.steps).toHaveLength(4);
    for (const s of CLIENT_QUOTE_GUIDE.steps) {
      expect(s.title.endsWith('?')).toBe(true);
      expect(s.why.length).toBeGreaterThan(10);
      expect(s.unlocks.length).toBeGreaterThan(10);
    }
  });
  it('vendor guide covers the 6 setup steps incl insurance + payout', () => {
    expect(VENDOR_SETUP_GUIDE.steps).toHaveLength(6);
    const text = VENDOR_SETUP_GUIDE.steps.map(s => `${s.title} ${s.what}`).join(' ');
    expect(text).toMatch(/insured/i);
    expect(text).toMatch(/Stripe/);
    expect(text).toMatch(/pressure washing/i);
  });
  it('auto-shows only until dismissed', () => {
    const empty = { getItem: () => null };
    const dismissed = { getItem: (k: string) => (k === guideStorageKey('vendor-setup') ? '1' : null) };
    expect(shouldAutoShowGuide('vendor-setup', empty)).toBe(true);
    expect(shouldAutoShowGuide('vendor-setup', dismissed)).toBe(false);
    expect(shouldAutoShowGuide('client-quote', null)).toBe(false);
  });
  it('steps remaining counts down to first job', () => {
    expect(stepsRemaining(VENDOR_SETUP_GUIDE, 1)).toBe(5);
    expect(stepsRemaining(VENDOR_SETUP_GUIDE, 6)).toBe(0);
    expect(stepsRemaining(CLIENT_QUOTE_GUIDE, 99)).toBe(0);
  });
});
