// ═══════════════════════════════════════════════════════════════════════
// INVOICE / RECEIPT EMAIL — decision planner (Dec 26, 2026).
//
// Pure logic for the generate-invoice Edge Function. The function
// resolves the payment + job, checks the caller actually owns the
// payment, and this planner decides whether a receipt email may be
// sent and builds its content lines. Unit-tested in
// src/lib/invoiceReceipt.test.ts.
//
// Why this exists: the Dec 26, 2026 silent-failure audit found the
// client payments page (/payments/overview) calling a generate-invoice
// function that has never existed — the invoice button silently failed
// on every click. The smallest TRUE behavior for that button is an
// emailed receipt summary (job reference, service, amount paid, date),
// which is what this planner backs.
// ═══════════════════════════════════════════════════════════════════════

export interface InvoiceReceiptFacts {
  recipientEmail: string | null;
  customerName: string | null;
  jobRef: string;
  serviceLabel: string | null;
  description: string | null;
  amountDisplay: string | null;
  dateDisplay: string | null;
  statusLabel: string | null;
}

export type InvoiceReceiptReason = "ok" | "unauthorized" | "no_recipient";

export interface InvoiceReceiptPlan {
  send: boolean;
  reason: InvoiceReceiptReason;
  subject: string;
}

export function planInvoiceReceipt(input: {
  authorized: boolean;
  recipientEmail: string | null;
  jobRef: string;
}): InvoiceReceiptPlan {
  const subject = `Your GreenScape Lux receipt — job ${input.jobRef}`;
  if (!input.authorized) return { send: false, reason: "unauthorized", subject };
  if (!input.recipientEmail) return { send: false, reason: "no_recipient", subject };
  return { send: true, reason: "ok", subject };
}

/** The summary lines rendered into the receipt email, in order. */
export function invoiceReceiptLines(facts: InvoiceReceiptFacts): Array<{ label: string; value: string }> {
  const lines: Array<{ label: string; value: string }> = [
    { label: "Job reference", value: facts.jobRef },
  ];
  if (facts.serviceLabel) lines.push({ label: "Service", value: facts.serviceLabel });
  if (facts.description) lines.push({ label: "Description", value: facts.description });
  if (facts.amountDisplay) lines.push({ label: "Amount paid", value: facts.amountDisplay });
  if (facts.dateDisplay) lines.push({ label: "Date", value: facts.dateDisplay });
  if (facts.statusLabel) lines.push({ label: "Status", value: facts.statusLabel });
  return lines;
}
