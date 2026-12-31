import { describe, it, expect } from 'vitest';
import { clientPaymentDisplayState, isQuoteStillPayable } from './clientPaymentState';

describe('clientPaymentDisplayState', () => {
  it('cancelled wins over a pending payment_status (the stuck processing bug)', () => {
    expect(clientPaymentDisplayState({ status: 'cancelled', payment_status: 'pending' })).toBe('cancelled');
  });

  it('cancelled wins over unpaid and paid payment_status', () => {
    expect(clientPaymentDisplayState({ status: 'cancelled', payment_status: 'unpaid' })).toBe('cancelled');
    expect(clientPaymentDisplayState({ status: 'cancelled', payment_status: 'paid', client_paid: true })).toBe('cancelled');
  });

  it('live job with payment_status paid shows paid even while status is still priced', () => {
    expect(clientPaymentDisplayState({ status: 'priced', payment_status: 'paid' })).toBe('paid');
  });

  it('live job with payment_status pending shows processing', () => {
    expect(clientPaymentDisplayState({ status: 'scheduled', payment_status: 'pending' })).toBe('processing');
    expect(clientPaymentDisplayState({ status: 'assigned', payment_status: 'pending' })).toBe('processing');
  });

  it('priced or quoted and unpaid is awaiting decision', () => {
    expect(clientPaymentDisplayState({ status: 'priced', payment_status: 'unpaid' })).toBe('awaiting_decision');
    expect(clientPaymentDisplayState({ status: 'quoted', payment_status: 'unpaid' })).toBe('awaiting_decision');
  });

  it('in-flight and completed statuses without a payment_status show paid', () => {
    expect(clientPaymentDisplayState({ status: 'scheduled', payment_status: 'unpaid' })).toBe('paid');
    expect(clientPaymentDisplayState({ status: 'completed', payment_status: null })).toBe('paid');
  });

  it('unpriced statuses fall back to not yet priced', () => {
    expect(clientPaymentDisplayState({ status: 'pending', payment_status: 'unpaid' })).toBe('not_yet_priced');
    expect(clientPaymentDisplayState({ status: null, payment_status: null })).toBe('not_yet_priced');
  });
});

describe('isQuoteStillPayable', () => {
  it('a quote whose job was cancelled is not payable', () => {
    expect(isQuoteStillPayable({ status: 'cancelled', payment_status: 'unpaid', client_paid: false })).toBe(false);
    expect(isQuoteStillPayable({ status: 'cancelled', payment_status: 'pending', client_paid: false })).toBe(false);
  });

  it('a quote whose job is already paid is not payable again', () => {
    expect(isQuoteStillPayable({ status: 'completed', payment_status: 'paid', client_paid: true })).toBe(false);
    expect(isQuoteStillPayable({ status: 'priced', payment_status: 'paid', client_paid: false })).toBe(false);
    expect(isQuoteStillPayable({ status: 'scheduled', payment_status: 'unpaid', client_paid: true })).toBe(false);
  });

  it('a live priced job quote stays payable', () => {
    expect(isQuoteStillPayable({ status: 'priced', payment_status: 'unpaid', client_paid: false })).toBe(true);
    expect(isQuoteStillPayable({ status: 'priced', payment_status: 'pending', client_paid: false })).toBe(true);
  });

  it('an unknown job never hides a quote', () => {
    expect(isQuoteStillPayable(null)).toBe(true);
    expect(isQuoteStillPayable(undefined)).toBe(true);
  });
});
