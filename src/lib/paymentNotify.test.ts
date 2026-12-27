import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  dedupKeyForPaymentEvent,
  formatCents,
  formatDollars,
  paymentEmailSubject,
  planPaymentNotification,
} from '../../supabase/functions/_shared/paymentNotify';
import {
  paymentFailedTemplate,
  paymentReceivedTemplate,
} from '../../supabase/functions/_shared/emailTemplates';

describe('payment planner — who gets a payment email', () => {
  it('payment received with a recipient sends', () => {
    const plan = planPaymentNotification({ kind: 'payment_received', recipientEmail: 'client@example.com', isTestJob: false });
    expect(plan).toEqual({ send: true, reason: 'ok' });
  });

  it('payment failed with a recipient sends', () => {
    const plan = planPaymentNotification({ kind: 'payment_failed', recipientEmail: 'client@example.com', isTestJob: false });
    expect(plan).toEqual({ send: true, reason: 'ok' });
  });

  it('test jobs never email', () => {
    const plan = planPaymentNotification({ kind: 'payment_received', recipientEmail: 'client@example.com', isTestJob: true });
    expect(plan).toEqual({ send: false, reason: 'test_job' });
  });

  it('no recipient means no send', () => {
    const plan = planPaymentNotification({ kind: 'payment_failed', recipientEmail: null, isTestJob: false });
    expect(plan).toEqual({ send: false, reason: 'no_recipient' });
  });
});

describe('payment dedup keys — a redelivered event must not double-email', () => {
  it('received keys on the payment intent, so checkout + PI events collide', () => {
    const fromCheckout = dedupKeyForPaymentEvent('payment_received', { paymentIntentId: 'pi_123', sessionId: 'cs_1', jobId: 'j1' });
    const fromIntent = dedupKeyForPaymentEvent('payment_received', { paymentIntentId: 'pi_123', eventId: 'evt_9', jobId: 'j1' });
    expect(fromCheckout).toBe('pi:pi_123');
    expect(fromIntent).toBe(fromCheckout);
  });

  it('received falls back to session, then job', () => {
    expect(dedupKeyForPaymentEvent('payment_received', { sessionId: 'cs_1', jobId: 'j1' })).toBe('session:cs_1');
    expect(dedupKeyForPaymentEvent('payment_received', { jobId: 'j1' })).toBe('job:j1');
  });

  it('failed keys on the event id, so an exact redelivery collides', () => {
    const a = dedupKeyForPaymentEvent('payment_failed', { eventId: 'evt_1', paymentIntentId: 'pi_1', jobId: 'j1' });
    const b = dedupKeyForPaymentEvent('payment_failed', { eventId: 'evt_1', paymentIntentId: 'pi_1', jobId: 'j1' });
    expect(a).toBe('event:evt_1');
    expect(a).toBe(b);
    // a genuinely new failed attempt is a new event and may email again
    const c = dedupKeyForPaymentEvent('payment_failed', { eventId: 'evt_2', paymentIntentId: 'pi_1', jobId: 'j1' });
    expect(c).not.toBe(a);
  });
});

describe('payment subjects and amounts', () => {
  it('subjects name the kind and the job reference', () => {
    expect(paymentEmailSubject('payment_received', 'GLX-J2243')).toContain('Payment received');
    expect(paymentEmailSubject('payment_received', 'GLX-J2243')).toContain('GLX-J2243');
    expect(paymentEmailSubject('payment_failed', 'GLX-J2243')).toContain('Payment failed');
  });

  it('formats cents and dollars, null-safe', () => {
    expect(formatCents(4500)).toBe('$45.00');
    expect(formatCents(null)).toBeNull();
    expect(formatDollars(45)).toBe('$45.00');
    expect(formatDollars(undefined)).toBeNull();
  });
});

describe('payment templates', () => {
  const args = {
    name: 'Whitney <script>',
    jobRef: 'GLX-J2243',
    serviceLabel: 'Lawn Care',
    amountDisplay: '$45.00',
    dashboardUrl: 'https://greenscapelux.com/client-dashboard/jobs',
  };

  it('received template confirms and explains next steps, escaped', () => {
    const html = paymentReceivedTemplate(args);
    expect(html).toContain('Payment Received');
    expect(html).toContain('GLX-J2243');
    expect(html).toContain('$45.00');
    expect(html).toContain('What happens next');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Whitney &lt;script&gt;');
  });

  it('failed template tells the client how to fix it', () => {
    const html = paymentFailedTemplate(args);
    expect(html).toContain('Did Not Go Through');
    expect(html).toContain('update your payment method');
    expect(html).toContain('GLX-J2243');
  });
});

describe('wiring — the webhook actually uses the planner', () => {
  const webhook = readFileSync('supabase/functions/stripe-webhook/index.ts', 'utf8');

  it('stripe-webhook plans, claims, and sends for both kinds', () => {
    expect(webhook).toContain('planPaymentNotification');
    expect(webhook).toContain('webhook_notification_log');
    expect(webhook).toContain("kind: 'payment_received'");
    expect(webhook).toContain("kind: 'payment_failed'");
  });

  it('payment failure also fires send-payment-followup from the webhook', () => {
    expect(webhook).toContain('send-payment-followup');
  });

  it('the test-mode notify hook is service-key gated and locked to the test inbox', () => {
    expect(webhook).toContain("peek.mode === 'test'");
    expect(webhook).toContain('cmatthews@greenscapelux.com');
    expect(webhook).toContain('`Bearer ${serverConfig.supabaseServiceRoleKey}`');
  });

  it('sender standard: noreply From, support@ reply_to (Dec 27 address rule)', () => {
    expect(webhook).toContain('noreply@greenscapelux.com');
    expect(webhook).toContain("const REPLY_TO = 'support@greenscapelux.com'");
    expect(webhook).not.toContain("const REPLY_TO = 'support.team@greenscapelux.com'");
  });
});
