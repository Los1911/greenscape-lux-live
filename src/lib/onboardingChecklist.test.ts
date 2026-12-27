import { describe, it, expect } from 'vitest';
import { computeOnboardingChecklist, OnboardingChecklistInput } from './onboardingChecklist';

const NOW = new Date('2026-12-26T12:00:00Z');

const completeInput: OnboardingChecklistInput = {
  termsAcceptedAt: '2026-12-20T00:00:00Z',
  hasAgreementAcceptance: true,
  stripePayoutsEnabled: true,
  connectPayoutsEnabled: false,
  stripeConnectId: 'acct_123',
  stripeDetailsSubmitted: true,
  insuranceFile: 'coi.pdf',
  insuranceVerified: true,
  insuranceExpiration: '2027-06-01',
  serviceZipCodes: '28215, 28202',
  specialties: ['landscaping'],
  weeklyCapacity: 5,
};

const item = (input: OnboardingChecklistInput, key: string) =>
  computeOnboardingChecklist(input, NOW).items.find((i) => i.key === key)!;

describe('onboarding checklist — fully complete record', () => {
  it('all six items done, complete flag set, progress 6 of 6', () => {
    const c = computeOnboardingChecklist(completeInput, NOW);
    expect(c.complete).toBe(true);
    expect(c.doneCount).toBe(6);
    expect(c.totalCount).toBe(6);
    expect(c.items.every((i) => i.done && i.reason === null)).toBe(true);
  });
  it('empty record: nothing done, every item carries a reason', () => {
    const c = computeOnboardingChecklist({}, NOW);
    expect(c.complete).toBe(false);
    expect(c.doneCount).toBe(0);
    expect(c.items.every((i) => !i.done && !!i.reason)).toBe(true);
  });
});

describe('agreement', () => {
  it('terms_accepted_at alone counts', () => {
    expect(item({ termsAcceptedAt: '2026-12-15T00:00:00Z' }, 'agreement').done).toBe(true);
  });
  it('acceptance row alone counts (terms_accepted_at can lag)', () => {
    expect(item({ hasAgreementAcceptance: true }, 'agreement').done).toBe(true);
  });
  it('neither source means not done', () => {
    expect(item({}, 'agreement').done).toBe(false);
  });
});

describe('stripe payouts', () => {
  it('stripe_payouts_enabled counts', () => {
    expect(item({ stripePayoutsEnabled: true }, 'stripe').done).toBe(true);
  });
  it('connect_payouts_enabled counts', () => {
    expect(item({ connectPayoutsEnabled: true }, 'stripe').done).toBe(true);
  });
  it('account created but payouts off is NOT done', () => {
    const i = item({ stripeConnectId: 'acct_1', stripeDetailsSubmitted: true }, 'stripe');
    expect(i.done).toBe(false);
    expect(i.reason).toMatch(/reviewing/i);
  });
  it('account created, details not submitted, gets the finish-setup reason', () => {
    const i = item({ stripeConnectId: 'acct_1' }, 'stripe');
    expect(i.done).toBe(false);
    expect(i.reason).toMatch(/finish your stripe setup/i);
  });
  it('no account at all gets the connect reason', () => {
    expect(item({}, 'stripe').reason).toMatch(/connect stripe/i);
  });
});

describe('insurance states are distinct', () => {
  it('verified, on file, future expiration: done', () => {
    const i = item({ insuranceFile: 'coi.pdf', insuranceVerified: true, insuranceExpiration: '2027-01-01' }, 'insurance');
    expect(i.done).toBe(true);
    expect(i.detail).toMatch(/verified/i);
  });
  it('verified with no expiration on record: done', () => {
    expect(item({ insuranceFile: 'coi.pdf', insuranceVerified: true }, 'insurance').done).toBe(true);
  });
  it('nothing on file: no-insurance reason', () => {
    const i = item({}, 'insurance');
    expect(i.done).toBe(false);
    expect(i.reason).toMatch(/no insurance on file/i);
  });
  it('uploaded but unverified: waiting-on-verification reason, different from no-file', () => {
    const i = item({ insuranceFile: 'coi.pdf', insuranceVerified: false, insuranceExpiration: '2027-01-01' }, 'insurance');
    expect(i.done).toBe(false);
    expect(i.reason).toMatch(/waiting on verification/i);
  });
  it('expired policy: expired reason even when verified', () => {
    const i = item({ insuranceFile: 'coi.pdf', insuranceVerified: true, insuranceExpiration: '2026-12-01' }, 'insurance');
    expect(i.done).toBe(false);
    expect(i.reason).toMatch(/expired on 2026-12-01/i);
  });
  it('expiration today is not yet expired', () => {
    const i = item({ insuranceFile: 'coi.pdf', insuranceVerified: true, insuranceExpiration: '2026-12-26' }, 'insurance');
    expect(i.done).toBe(true);
  });
});

describe('areas, trades, capacity', () => {
  it('zips parsed from the free-text field', () => {
    const i = item({ serviceZipCodes: '28215, 28202 28277' }, 'areas');
    expect(i.done).toBe(true);
    expect(i.detail).toMatch(/3 ZIP codes/);
  });
  it('work-area rows count as saved areas', () => {
    expect(item({ workAreaZips: ['28273'] }, 'areas').done).toBe(true);
  });
  it('blank zip text is not done', () => {
    expect(item({ serviceZipCodes: '  ' }, 'areas').done).toBe(false);
  });
  it('specialties non-empty: trades done; empty: not done', () => {
    expect(item({ specialties: ['landscaping'] }, 'trades').done).toBe(true);
    expect(item({ specialties: [] }, 'trades').done).toBe(false);
    expect(item({}, 'trades').done).toBe(false);
  });
  it('capacity must be a positive number', () => {
    expect(item({ weeklyCapacity: 10 }, 'capacity').done).toBe(true);
    expect(item({ weeklyCapacity: 10 }, 'capacity').detail).toMatch(/10 jobs per week/);
    expect(item({ weeklyCapacity: 0 }, 'capacity').done).toBe(false);
    expect(item({ weeklyCapacity: null }, 'capacity').done).toBe(false);
  });
});

describe('mixed record progress', () => {
  it('Brad-shaped record (agreement only) reads 1 of 6 with five reasons', () => {
    const c = computeOnboardingChecklist({ hasAgreementAcceptance: true }, NOW);
    expect(c.doneCount).toBe(1);
    expect(c.complete).toBe(false);
    expect(c.items.filter((i) => !i.done).every((i) => !!i.reason)).toBe(true);
  });
  it('every incomplete item deep-links to a wizard step', () => {
    const c = computeOnboardingChecklist({}, NOW);
    for (const i of c.items) expect(i.href).toMatch(/^\/landscaper-dashboard\/profile\?setup=\d$/);
  });
});

describe('payout override (Brad-only manual settlement)', () => {
  const BRAD = 'begreenlawnmaintenance@gmail.com';
  const FUTURE = '2027-01-25T00:00:00Z'; // after NOW (2026-12-26)
  const PAST = '2026-12-01T00:00:00Z'; // before NOW

  it('active + unexpired override satisfies the stripe item for Brad only', () => {
    const i = item(
      { recordEmail: BRAD, payoutOverride: true, payoutOverrideExpiresAt: FUTURE },
      'stripe',
    );
    expect(i.done).toBe(true);
    expect(i.viaOverride).toBe(true);
    expect(i.reason).toBe(null);
    expect(i.detail).toMatch(/Manual settlement until Jan 25, 2027/);
    expect(i.detail).toMatch(/finish Stripe payouts to switch to automatic payouts/);
  });

  it('expired override does NOT satisfy the stripe item', () => {
    const i = item(
      { recordEmail: BRAD, payoutOverride: true, payoutOverrideExpiresAt: PAST },
      'stripe',
    );
    expect(i.done).toBe(false);
    expect(i.viaOverride).toBeFalsy();
    expect(i.reason).toMatch(/override has expired/i);
  });

  it('override with no expiry does NOT satisfy the stripe item', () => {
    const i = item(
      { recordEmail: BRAD, payoutOverride: true, payoutOverrideExpiresAt: null },
      'stripe',
    );
    expect(i.done).toBe(false);
  });

  it('flag off does NOT satisfy the stripe item', () => {
    const i = item(
      { recordEmail: BRAD, payoutOverride: false, payoutOverrideExpiresAt: FUTURE },
      'stripe',
    );
    expect(i.done).toBe(false);
    expect(i.viaOverride).toBeFalsy();
  });

  it('any other record does NOT satisfy the stripe item even with the flag set', () => {
    const i = item(
      { recordEmail: 'someoneelse@example.com', payoutOverride: true, payoutOverrideExpiresAt: FUTURE },
      'stripe',
    );
    expect(i.done).toBe(false);
    expect(i.viaOverride).toBeFalsy();
  });

  it('email match is case-insensitive and trims whitespace', () => {
    const i = item(
      { recordEmail: '  BeGreenLawnMaintenance@Gmail.com ', payoutOverride: true, payoutOverrideExpiresAt: FUTURE },
      'stripe',
    );
    expect(i.done).toBe(true);
    expect(i.viaOverride).toBe(true);
  });

  it('real enabled payouts take precedence and are not marked viaOverride', () => {
    const i = item(
      {
        recordEmail: BRAD,
        payoutOverride: true,
        payoutOverrideExpiresAt: FUTURE,
        stripePayoutsEnabled: true,
      },
      'stripe',
    );
    expect(i.done).toBe(true);
    expect(i.viaOverride).toBeFalsy();
    expect(i.detail).toBe('Payouts enabled');
  });

  it('override does NOT waive capacity: Brad record with override on is 5 of 6, not complete', () => {
    const c = computeOnboardingChecklist(
      {
        ...completeInput,
        stripePayoutsEnabled: false,
        connectPayoutsEnabled: false,
        weeklyCapacity: null,
        recordEmail: BRAD,
        payoutOverride: true,
        payoutOverrideExpiresAt: FUTURE,
      },
      NOW,
    );
    expect(c.doneCount).toBe(5);
    expect(c.complete).toBe(false);
    expect(c.items.find((i) => i.key === 'capacity')!.done).toBe(false);
    expect(c.items.find((i) => i.key === 'stripe')!.done).toBe(true);
  });

  it('with capacity set and override active, Brad reaches 6 of 6', () => {
    const c = computeOnboardingChecklist(
      {
        ...completeInput,
        stripePayoutsEnabled: false,
        connectPayoutsEnabled: false,
        recordEmail: BRAD,
        payoutOverride: true,
        payoutOverrideExpiresAt: FUTURE,
      },
      NOW,
    );
    expect(c.doneCount).toBe(6);
    expect(c.complete).toBe(true);
  });
});
