import { describe, it, expect } from 'vitest';
import { dispatchBlockers, verifiedPayingClientCount } from './dispatchReadiness';
describe('verified paying clients', () => {
  it('paid before completion and cancelled do not count', () => {
    expect(verifiedPayingClientCount([
      {status:'assigned',payment_status:'paid',client_email:'a@x.com'},
      {status:'cancelled',payment_status:'paid',client_email:'b@x.com'},
      {status:'completed',payment_status:'paid',client_email:'c@x.com'},
      {status:'completed',payment_status:'paid',client_email:'c@x.com'},
      {status:'completed',payment_status:'paid',is_test_data:true,client_email:'d@x.com'},
      {status:'completed',payment_status:'paid',refund_id:'r1',client_email:'e@x.com'},
    ])).toBe(1);
  });
});
describe('dispatch readiness', () => {
  const ready = {approved:true,agreement_accepted:true,stripe_payouts_enabled:true,insurance_file:'coi.pdf',service_zip_codes:'28215',weekly_capacity:5,available:true,trades:['lawn_care']};
  it('ready operator has no blockers', () => expect(dispatchBlockers(ready)).toEqual([]));
  it('approved only is blocked with reasons', () => {
    const b = dispatchBlockers({approved:true});
    expect(b).toContain('vendor agreement missing');
    expect(b).toContain('Stripe payouts not ready');
    expect(b).toContain('capacity missing');
  });
  it('regulated trade needs license', () => expect(dispatchBlockers({...ready,trades:['tree_care']})).toContain('license not on file'));
  it('terms_accepted_at alone satisfies the agreement item (queued item 10)', () => {
    const { agreement_accepted, ...noRow } = ready as any;
    expect(dispatchBlockers({ ...noRow, agreement_accepted: false, terms_accepted_at: '2026-12-26T00:00:00Z' })).toEqual([]);
    expect(dispatchBlockers({ ...noRow, agreement_accepted: false, terms_accepted_at: null })).toContain('vendor agreement missing');
  });
});
