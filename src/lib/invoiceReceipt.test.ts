import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  invoiceReceiptLines,
  planInvoiceReceipt,
  type InvoiceReceiptFacts,
} from '../../supabase/functions/_shared/invoiceReceipt';
import { invoiceReceiptTemplate } from '../../supabase/functions/_shared/emailTemplates';

const facts: InvoiceReceiptFacts = {
  recipientEmail: 'client@example.com',
  customerName: 'Whitney',
  jobRef: 'GLX-J2243',
  serviceLabel: 'Lawn Care',
  description: 'Lawn care service',
  amountDisplay: '$45.00',
  dateDisplay: 'August 3, 2026',
  statusLabel: 'Paid',
};

describe('invoice receipt planner', () => {
  it('authorized owner with a recipient sends', () => {
    const plan = planInvoiceReceipt({ authorized: true, recipientEmail: facts.recipientEmail, jobRef: facts.jobRef });
    expect(plan.send).toBe(true);
    expect(plan.reason).toBe('ok');
    expect(plan.subject).toContain('GLX-J2243');
  });

  it('a caller who does not own the payment gets nothing', () => {
    const plan = planInvoiceReceipt({ authorized: false, recipientEmail: facts.recipientEmail, jobRef: facts.jobRef });
    expect(plan).toMatchObject({ send: false, reason: 'unauthorized' });
  });

  it('no recipient on file means no send', () => {
    const plan = planInvoiceReceipt({ authorized: true, recipientEmail: null, jobRef: facts.jobRef });
    expect(plan).toMatchObject({ send: false, reason: 'no_recipient' });
  });

  it('lines carry reference, service, amount, date, status — in order', () => {
    const lines = invoiceReceiptLines(facts);
    expect(lines.map((l) => l.label)).toEqual([
      'Job reference',
      'Service',
      'Description',
      'Amount paid',
      'Date',
      'Status',
    ]);
    expect(lines[3].value).toBe('$45.00');
  });

  it('lines skip missing facts instead of printing blanks', () => {
    const lines = invoiceReceiptLines({ ...facts, serviceLabel: null, description: null, dateDisplay: null });
    expect(lines.map((l) => l.label)).toEqual(['Job reference', 'Amount paid', 'Status']);
  });

  it('template renders the summary lines', () => {
    const html = invoiceReceiptTemplate({
      name: 'Whitney',
      jobRef: 'GLX-J2243',
      lines: invoiceReceiptLines(facts),
      dashboardUrl: 'https://greenscapelux.com/payments/overview',
    });
    expect(html).toContain('Your Receipt');
    expect(html).toContain('Amount paid');
    expect(html).toContain('$45.00');
  });
});

describe('wiring — generate-invoice is real and the page tells the truth', () => {
  const fn = readFileSync('supabase/functions/generate-invoice/index.ts', 'utf8');
  const page = readFileSync('src/pages/payments/PaymentOverview.tsx', 'utf8');

  it('the function checks ownership against the caller JWT, not a body user id', () => {
    expect(fn).toContain('extractCallerUserId');
    expect(fn).toContain('Not your payment');
    expect(fn).not.toContain('body.userId');
  });

  it('the function sends via the sender standard', () => {
    expect(fn).toContain('noreply@greenscapelux.com');
    expect(fn).toContain('const REPLY_TO = "support@greenscapelux.com"');
    expect(fn).not.toContain('support.team@greenscapelux.com');
    expect(fn).toContain('cmatthews@greenscapelux.com'); // test-mode lock
  });

  it('the page no longer fakes a PDF download', () => {
    expect(page).not.toContain('application/pdf');
    expect(page).not.toContain('handleDownloadInvoice');
    expect(page).toContain('handleEmailReceipt');
    expect(page).toContain("invoke('generate-invoice'");
  });
});
