import { describe, it, expect } from 'vitest';
import { deriveOperatorState, countDispatchReadyByTrade, operatorStateSummary, OPERATOR_STATE_LABELS } from './operatorStates';

// Brad-shaped record: everything on file except live Stripe payouts,
// carried by the Brad-only payout override (Dec 26, 2026 migration).
const bradUnderOverride = {
  approved: true,
  agreement_accepted: true,
  stripe_payouts_enabled: false,
  connect_payouts_enabled: false,
  record_email: 'begreenlawnmaintenance@gmail.com',
  payout_override: true,
  payout_override_expires_at: '2027-01-27T00:00:00Z',
  insurance_file: 'coi.pdf',
  insurance_verified: true,
  service_zip_codes: '28215',
  weekly_capacity: 50,
  available: true,
  trades: ['lawn_care'],
};

const fullyVerified = {
  ...bradUnderOverride,
  stripe_payouts_enabled: true,
  payout_override: false,
  payout_override_expires_at: null,
};

describe('operator states (Blueprint Section 03)', () => {
  it('fully verified operator with no blockers is dispatch_ready via stripe', () => {
    const r = deriveOperatorState(fullyVerified, new Date('2027-01-01T00:00:00Z'));
    expect(r.state).toBe('dispatch_ready');
    expect(r.verified).toBe(true);
    expect(r.settlement_mode).toBe('stripe');
    expect(r.blockers).toEqual([]);
  });

  it('override makes Brad dispatch_ready but NOT verified, with expiry carried', () => {
    const r = deriveOperatorState(bradUnderOverride, new Date('2027-01-01T00:00:00Z'));
    expect(r.state).toBe('dispatch_ready');
    expect(r.verified).toBe(false);
    expect(r.missing_verification).toContain('Stripe payouts not ready');
    expect(r.settlement_mode).toBe('manual_override');
    expect(r.override_expires_at).toBe('2027-01-27T00:00:00Z');
  });

  it('expired override drops the operator back to seated with no manual flip', () => {
    const r = deriveOperatorState(bradUnderOverride, new Date('2027-01-28T00:00:00Z'));
    expect(r.state).toBe('seated');
    expect(r.settlement_mode).toBe('none');
    expect(r.blockers).toContain('Stripe payouts not ready');
  });

  it('override on any other record never applies (email pin)', () => {
    const r = deriveOperatorState(
      { ...bradUnderOverride, record_email: 'someoneelse@example.com' },
      new Date('2027-01-01T00:00:00Z'),
    );
    expect(r.state).toBe('seated');
    expect(r.settlement_mode).toBe('none');
  });

  it('terms_accepted_at alone satisfies agreement in the derivation (item 10)', () => {
    const r = deriveOperatorState(
      { ...fullyVerified, agreement_accepted: false, terms_accepted_at: '2026-12-26T00:00:00Z' },
      new Date('2027-01-01T00:00:00Z'),
    );
    expect(r.state).toBe('dispatch_ready');
    expect(r.missing_verification).toEqual([]);
  });

  it('verified but unapproved operator sits at verified, not dispatch_ready', () => {
    const r = deriveOperatorState({ ...fullyVerified, approved: false }, new Date('2027-01-01T00:00:00Z'));
    expect(r.state).toBe('verified');
    expect(r.blockers).toContain('not approved');
  });

  it('state labels cover every derived state', () => {
    expect(OPERATOR_STATE_LABELS).toEqual({
      seated: 'Seated',
      verified: 'Verified',
      dispatch_ready: 'Dispatch ready',
    });
  });

  it('display summary spells out manual override settlement and expiry (Brad)', () => {
    const r = deriveOperatorState(bradUnderOverride, new Date('2027-01-01T00:00:00Z'));
    expect(operatorStateSummary(r)).toBe(
      'Dispatch ready · settlement: manual override · override expires 2027-01-27',
    );
  });

  it('display summary leaves normal stripe settlement implicit', () => {
    const r = deriveOperatorState(fullyVerified, new Date('2027-01-01T00:00:00Z'));
    expect(operatorStateSummary(r)).toBe('Dispatch ready');
  });

  it('display summary for a seated operator is just the label', () => {
    const r = deriveOperatorState(
      { ...bradUnderOverride, record_email: 'someoneelse@example.com' },
      new Date('2027-01-01T00:00:00Z'),
    );
    expect(operatorStateSummary(r)).toBe('Seated');
  });

  it('bench counts dispatch-ready operators per trade only', () => {
    expect(
      countDispatchReadyByTrade([
        { state: 'dispatch_ready', trades: ['lawn_care'] },
        { state: 'seated', trades: ['lawn_care'] },
        { state: 'dispatch_ready', trades: ['trash_out'] },
      ]),
    ).toEqual({ lawn_care: 1, trash_out: 1 });
  });
});
