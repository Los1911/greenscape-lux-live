import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// ═══════════════════════════════════════════════════════════════════════
// ADDRESS RULE (Carlos, Dec 27, 2026): every email address has one job.
//   info@          — general / public inquiries only
//   support@       — customer support only
//   support.team@  — operator-facing only
//   cmatthews@     — Carlos / partners
//   admin.1@       — internal
//
// Before this change, support@ was published NOWHERE in the app and
// every public support contact point pointed at the operator inbox
// (support.team@). These source assertions pin the fix: public/client
// surfaces and client-facing email reply_to use support@; operator
// surfaces keep support.team@.
// ═══════════════════════════════════════════════════════════════════════

const read = (p: string) => readFileSync(p, 'utf8');

const CLIENT = 'support@greenscapelux.com';
const OPERATOR = 'support.team@greenscapelux.com';

describe('address rule — public/client UI contact points use support@', () => {
  const cases: Array<[string, string]> = [
    ['footer (Email Support mailto + displayed support line)', 'src/components/Footer.tsx'],
    ['error boundary contact link', 'src/components/ErrorBoundary.tsx'],
    ['report-an-issue mailto', 'src/components/LuxuryServices.tsx'],
    ['live chat modal displayed email', 'src/components/client/LiveChatModal.tsx'],
    ['review complaint mailto', 'src/components/client/ReviewReferralPrompt.tsx'],
    ['role selector contact link (public pre-login page)', 'src/components/routing/RouteConsolidator.tsx'],
  ];
  for (const [label, path] of cases) {
    it(label, () => {
      const src = read(path);
      expect(src).toContain(CLIENT);
      expect(src).not.toContain(OPERATOR);
    });
  }

  it('footer still publishes info@ for general contact', () => {
    expect(read('src/components/Footer.tsx')).toContain('info@greenscapelux.com');
  });
});

describe('address rule — operator UI keeps support.team@', () => {
  it('landscaper dashboard footer', () => {
    const src = read('src/components/landscaper/DashboardFooter.tsx');
    expect(src).toContain(OPERATOR);
    expect(src).not.toContain(CLIENT);
  });
});

describe('address rule — client-facing email sends reply to support@', () => {
  it('stripe-webhook payment emails (client)', () => {
    const src = read('supabase/functions/stripe-webhook/index.ts');
    expect(src).toContain(`const REPLY_TO = '${CLIENT}'`);
  });

  it('generate-invoice receipt email (client)', () => {
    const src = read('supabase/functions/generate-invoice/index.ts');
    expect(src).toContain(`const REPLY_TO = "${CLIENT}"`);
    expect(src).not.toContain(OPERATOR);
  });

  it('create-quote-and-job-public customer quote confirmation', () => {
    const src = read('supabase/functions/create-quote-and-job-public/index.ts');
    expect(src).toContain(`reply_to: '${CLIENT}'`);
  });

  it('job-message-notify: reply_to follows the participant recipient', () => {
    const src = read('supabase/functions/job-message-notify/index.ts');
    expect(src).toContain(`REPLY_TO_CLIENT = "${CLIENT}"`);
    expect(src).toContain(`REPLY_TO_OPERATOR = "${OPERATOR}"`);
  });

  it('send-notification: reply_to resolved from the recipient profile role', () => {
    const src = read('supabase/functions/send-notification/index.ts');
    expect(src).toContain(`'${CLIENT}'`);
    expect(src).toContain(`replyTo = '${OPERATOR}'`);
    expect(src).toContain('reply_to: replyTo');
  });
});

describe('address rule — operator-facing email keeps support.team@ reply_to', () => {
  const cases: Array<[string, string]> = [
    ['landscaper-signup-email', 'supabase/functions/landscaper-signup-email/index.ts'],
    ['onboarding-checklist-email', 'supabase/functions/onboarding-checklist-email/index.ts'],
    ['send-payout-notification', 'supabase/functions/send-payout-notification/index.ts'],
    ['unified-email (Stripe Connect status, landscaper)', 'supabase/functions/unified-email/index.ts'],
    ['partner-signup-email', 'supabase/functions/partner-signup-email/index.ts'],
    ['partner-notify', 'supabase/functions/partner-notify/index.ts'],
  ];
  for (const [label, path] of cases) {
    it(label, () => {
      expect(read(path)).toContain(OPERATOR);
    });
  }

  it('no From addresses changed: client noreply@ / operator support.team@ From intact', () => {
    expect(read('supabase/functions/stripe-webhook/index.ts')).toContain("GreenScape Lux <noreply@greenscapelux.com>");
    expect(read('supabase/functions/onboarding-checklist-email/index.ts')).toContain('GreenScape Lux <support.team@greenscapelux.com>');
  });
});
