import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { serverConfig } from "../_shared/serverConfig.ts";
import { invoiceReceiptTemplate } from "../_shared/emailTemplates.ts";
import { invoiceReceiptLines, planInvoiceReceipt } from "../_shared/invoiceReceipt.ts";
import { formatDollars } from "../_shared/paymentNotify.ts";

// ═══════════════════════════════════════════════════════════════════════
// GENERATE-INVOICE — emailed receipt summary (Dec 26, 2026).
//
// Why this exists: the Dec 26, 2026 silent-failure audit found the
// client payments page (/payments/overview) invoking a
// generate-invoice function that has NEVER existed — the invoice
// button silently failed on every click (and the page pretended a PDF
// was downloading). The smallest TRUE behavior for that button: email
// the client a receipt summary for the payment (job reference,
// service, amount paid, date, status). That is what this function
// does; the page now reports "receipt emailed" instead of faking a
// download.
//
// Contract: POST { transactionId } where transactionId is a
// public.payments row id. The caller must own the payment (payments.
// customer_id, or the job's client ids) or be an admin — checked
// against the caller's JWT, never against a body-supplied user id.
//
// Sender standard (PR #91, address rule Dec 27, 2026): From
// noreply@greenscapelux.com, reply_to support@greenscapelux.com
// (this receipt goes to the client; customer support is support@'s
// job, support.team@ is operator-facing only).
//
// TEST MODE: { mode:'test', transactionId } redirects the send to
// cmatthews@greenscapelux.com with a [TEST] subject prefix and reports
// the intended recipient. Nobody else can be emailed in test mode.
// ═══════════════════════════════════════════════════════════════════════

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-application-name",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const TEST_EMAIL = "cmatthews@greenscapelux.com";
const FROM_NO_REPLY = "GreenScape Lux <noreply@greenscapelux.com>";
const REPLY_TO = "support@greenscapelux.com";
const SITE_URL = "https://greenscapelux.com";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  serverConfig.supabaseServiceRoleKey,
);

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function extractCallerUserId(req: Request): string | null {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.sub || null;
  } catch {
    return null;
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed" }, 405);

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const transactionId = typeof body.transactionId === "string" ? body.transactionId : "";
    const test = body.mode === "test";
    if (!transactionId) return json({ success: false, error: "transactionId is required" }, 400);

    const callerId = extractCallerUserId(req);
    if (!callerId && !test) return json({ success: false, error: "Authentication required" }, 401);

    const { data: payment, error: payErr } = await supabase
      .from("payments")
      .select("id, job_id, customer_id, amount, currency, status, description, paid_at, completed_at, created_at")
      .eq("id", transactionId)
      .maybeSingle();
    if (payErr || !payment) return json({ success: false, error: "Payment not found" }, 404);

    let job: Record<string, unknown> | null = null;
    if (payment.job_id) {
      const { data } = await supabase
        .from("jobs")
        .select("id, display_id, customer_name, client_email, client_id, client_user_id, user_id, service_name, service_type")
        .eq("id", payment.job_id as string)
        .maybeSingle();
      job = (data as Record<string, unknown> | null) ?? null;
    }

    // Authorization: admin, the payment's customer, or the job's client.
    let authorized = test; // test mode still resolves facts; sends are locked to the test inbox
    if (callerId) {
      const jobClientIds = job
        ? [job.client_id, job.client_user_id, job.user_id].filter(Boolean)
        : [];
      if (payment.customer_id === callerId || jobClientIds.includes(callerId)) {
        authorized = true;
      } else {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", callerId)
          .maybeSingle();
        if (profile?.role === "admin") authorized = true;
      }
    }
    if (!authorized) return json({ success: false, error: "Not your payment" }, 403);

    const jobRef = (job?.display_id as string) ||
      (job?.id ? String(job.id).slice(0, 8) : String(payment.id).slice(0, 8));

    // Recipient: the job's client email, else the caller's own email.
    let recipient: string | null = (job?.client_email as string) || null;
    if (!recipient && callerId) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("email")
        .eq("id", callerId)
        .maybeSingle();
      recipient = (profile?.email as string) || null;
      if (!recipient) {
        try {
          const { data } = await supabase.auth.admin.getUserById(callerId);
          recipient = data?.user?.email ?? null;
        } catch { /* recipient stays null → planner reports no_recipient */ }
      }
    }

    const plan = planInvoiceReceipt({ authorized: true, recipientEmail: recipient, jobRef });
    if (!plan.send || !recipient) {
      return json({ success: false, emailed: false, reason: plan.reason, intended_recipient: recipient });
    }

    const paidDate = (payment.paid_at as string) || (payment.completed_at as string) || (payment.created_at as string);
    const dateDisplay = paidDate
      ? new Date(paidDate).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
      : null;
    const statusRaw = String(payment.status || "");
    const statusLabel = statusRaw === "completed" || statusRaw === "succeeded"
      ? "Paid"
      : statusRaw.charAt(0).toUpperCase() + statusRaw.slice(1);

    const facts = {
      recipientEmail: recipient,
      customerName: (job?.customer_name as string) || null,
      jobRef,
      serviceLabel: (job?.service_name as string) || (job?.service_type as string) || null,
      description: (payment.description as string) || null,
      amountDisplay: formatDollars(typeof payment.amount === "number" ? payment.amount : Number(payment.amount)),
      dateDisplay,
      statusLabel,
    };

    const to = test ? TEST_EMAIL : recipient;
    const subject = test ? `[TEST] ${plan.subject}` : plan.subject;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${serverConfig.resendApiKey}`,
      },
      body: JSON.stringify({
        from: FROM_NO_REPLY,
        reply_to: REPLY_TO,
        to: [to],
        subject,
        html: invoiceReceiptTemplate({
          name: facts.customerName || "there",
          jobRef,
          lines: invoiceReceiptLines(facts),
          dashboardUrl: `${SITE_URL}/payments/overview`,
        }),
      }),
    });
    const resData = await res.json().catch(() => ({} as Record<string, unknown>));
    if (!res.ok) {
      return json({ success: false, emailed: false, reason: "send_failed", error: (resData as { message?: string })?.message || `Resend HTTP ${res.status}` }, 502);
    }

    return json({
      success: true,
      emailed: true,
      test,
      intended_recipient: recipient,
      sent_to: to,
      subject,
      resend_id: (resData as { id?: string })?.id,
    });
  } catch (error) {
    console.error("[generate-invoice] function error:", error);
    return json({ success: false, error: String((error as Error)?.message || error) }, 500);
  }
});
