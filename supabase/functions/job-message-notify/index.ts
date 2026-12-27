import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { Resend } from "resend";
import {
  jobMessageAdminAlertTemplate,
  jobMessageNotificationTemplate,
} from "../_shared/emailTemplates.ts";
import {
  isTestJobRecord,
  planJobMessageNotifications,
  type JobMessagePlan,
} from "../_shared/jobMessageNotify.ts";
import { serverConfig } from "../_shared/serverConfig.ts";

// ═══════════════════════════════════════════════════════════════════════
// JOB MESSAGE EMAIL ALERTS — Dec 26, 2026 (Carlos approved the safety
// net after the Whitney case: a paying client's August 2026 job
// messages were never seen because messaging notified nobody outside
// the app).
//
// Invoked fire-and-forget by the AFTER INSERT trigger
// trg_gsl_job_message_alerts on public.job_messages (migration
// 20261226_job_message_email_alerts.sql), which POSTs
// {messageId, jobId, source:'job-message-trigger'} with the service
// role key from Vault — the same pg_net pattern as geocoding. The
// trigger already gates non-human roles and canned 'admin' rows at the
// SQL level; this function re-applies the full decision via the shared
// planner in _shared/jobMessageNotify.ts (defense in depth, and the
// planner is the unit-tested surface).
//
// WHAT IT SENDS (real sends):
//   - The other participant gets a short email: new message, job
//     reference, 140-char preview, dashboard link. From follows the
//     Dec 26 sender standard: noreply@ for clients (client-facing),
//     support.team@ for landscapers (operator-facing). Reply_to
//     follows the recipient (address rule, Dec 27, 2026):
//     support@greenscapelux.com for clients (customer support),
//     support.team@ for landscapers (operator-facing). The admin
//     alert keeps its existing reply_to.
//   - The admin alert address (ADMIN_ALERT_EMAIL env, default
//     admin.1@greenscapelux.com — the codebase's internal-notification
//     address) gets an alert on every client/landscaper post.
//   - System rows never email (planner rules), and test jobs never
//     email (codebase convention) — the response still reports the
//     computed payloads so behavior is auditable without sending.
//
// AUTH: callers must present the service role key as the bearer token
// (the trigger does; test invocations do). verify_jwt is also on.
//
// TEST MODE: {mode:'test', message_id} or {mode:'test', simulate:{…}}
// redirects EVERY send to cmatthews@greenscapelux.com with a [TEST]
// subject prefix and reports the intended recipients in the response.
// Nobody else can be emailed in test mode.
// ═══════════════════════════════════════════════════════════════════════

const SITE_URL = "https://greenscapelux.com";
const TEST_EMAIL = "cmatthews@greenscapelux.com";
const ADMIN_ALERT_EMAIL = Deno.env.get("ADMIN_ALERT_EMAIL") || "admin.1@greenscapelux.com";
const FROM_NO_REPLY = "GreenScape Lux <noreply@greenscapelux.com>";
const FROM_SUPPORT = "GreenScape Lux <support.team@greenscapelux.com>";
const REPLY_TO = "support.team@greenscapelux.com";
const REPLY_TO_CLIENT = "support@greenscapelux.com";
const REPLY_TO_OPERATOR = "support.team@greenscapelux.com";
const ADMIN_EMAIL_ALLOWLIST = new Set(["cmatthews@greenscapelux.com", "admin.1@greenscapelux.com"]);

const ALLOW_ORIGINS = new Set(["https://greenscapelux.com", "http://localhost:5173"]);

function cors(origin?: string | null) {
  const allowed = origin && ALLOW_ORIGINS.has(origin) ? origin : "https://greenscapelux.com";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, x-client-info, apikey, x-application-name",
    "Access-Control-Max-Age": "86400",
    "Content-Type": "application/json",
  };
}

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  serverConfig.supabaseServiceRoleKey,
);
const resend = new Resend(serverConfig.resendApiKey);

interface ProfileLite {
  email: string | null;
  full_name: string | null;
  role: string | null;
}

async function getProfile(userId: string | null): Promise<ProfileLite | null> {
  if (!userId) return null;
  const { data } = await supabase
    .from("profiles")
    .select("email, full_name, role")
    .eq("id", userId)
    .maybeSingle();
  return (data as ProfileLite | null) ?? null;
}

async function getAuthEmail(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data } = await supabase.auth.admin.getUserById(userId);
    return data?.user?.email ?? null;
  } catch {
    return null;
  }
}

interface EmailRecord {
  kind: "participant" | "admin_alert";
  intended_to: string;
  sent_to: string | null;
  from: string;
  subject: string;
  sent: boolean;
  resend_id?: string;
  error?: string;
}

async function sendEmail(opts: {
  kind: "participant" | "admin_alert";
  intendedTo: string;
  from: string;
  replyTo: string;
  subject: string;
  html: string;
  test: boolean;
  records: EmailRecord[];
}) {
  const to = opts.test ? TEST_EMAIL : opts.intendedTo;
  const subject = opts.test ? `[TEST] ${opts.subject}` : opts.subject;
  const record: EmailRecord = {
    kind: opts.kind,
    intended_to: opts.intendedTo,
    sent_to: null,
    from: opts.from,
    subject,
    sent: false,
  };
  try {
    const result = await resend.emails.send({
      from: opts.from,
      replyTo: opts.replyTo,
      to: [to],
      subject,
      html: opts.html,
    });
    if (result.error) throw new Error(JSON.stringify(result.error));
    record.sent = true;
    record.sent_to = to;
    record.resend_id = result.data?.id;
  } catch (e) {
    record.error = String(e);
    console.error("[job-message-notify] send failed", opts.kind, opts.intendedTo, record.error);
  }
  opts.records.push(record);
}

interface MessageContext {
  messageId: string | null;
  jobId: string;
  senderId: string;
  senderRole: string;
  messageText: string;
}

async function processMessage(ctx: MessageContext, test: boolean) {
  const { data: job, error: jobErr } = await supabase
    .from("jobs")
    .select(
      "id, display_id, customer_name, is_test_data, client_id, client_user_id, assigned_to, landscaper_id, client_email, landscaper_email, service_type, service_name",
    )
    .eq("id", ctx.jobId)
    .maybeSingle();
  if (jobErr || !job) throw new Error(`job not found: ${ctx.jobId}`);

  const jobRef = (job.display_id as string) || String(job.id).slice(0, 8);
  const serviceLabel = (job.service_name as string) || (job.service_type as string) || null;

  // Resolve participants the same way the live in-app trigger does:
  // client_user_id/client_id on the job; landscaper via the landscapers
  // row (landscaper_id) or assigned_to.
  const clientUserId = (job.client_user_id as string) || (job.client_id as string) || null;
  let landscaperUserId: string | null = null;
  let landscaperRowEmail: string | null = null;
  if (job.landscaper_id) {
    const { data: land } = await supabase
      .from("landscapers")
      .select("user_id, email")
      .eq("id", job.landscaper_id as string)
      .maybeSingle();
    if (land) {
      landscaperUserId = (land.user_id as string) || null;
      landscaperRowEmail = (land.email as string) || null;
    }
  }
  if (!landscaperUserId && job.assigned_to) landscaperUserId = job.assigned_to as string;
  if (!landscaperUserId && job.landscaper_id) {
    const p = await getProfile(job.landscaper_id as string);
    if (p) landscaperUserId = job.landscaper_id as string;
  }

  const [clientProfile, landscaperProfile, senderProfile] = await Promise.all([
    getProfile(clientUserId),
    getProfile(landscaperUserId),
    getProfile(ctx.senderId),
  ]);

  const clientEmail =
    clientProfile?.email || (job.client_email as string) || (await getAuthEmail(clientUserId));
  const landscaperEmail =
    landscaperProfile?.email || landscaperRowEmail || (job.landscaper_email as string) ||
    (await getAuthEmail(landscaperUserId));

  const senderEmail = senderProfile?.email || (await getAuthEmail(ctx.senderId));
  const senderName = senderProfile?.full_name || senderEmail || "Someone";
  const senderIsGenuineAdmin =
    senderProfile?.role === "admin" ||
    (!!senderEmail && ADMIN_EMAIL_ALLOWLIST.has(senderEmail.toLowerCase()));

  const plan: JobMessagePlan = planJobMessageNotifications({
    senderRole: ctx.senderRole,
    senderIsGenuineAdmin,
    senderId: ctx.senderId,
    client: clientUserId || clientEmail ? { userId: clientUserId, reachable: !!clientEmail } : null,
    landscaper: landscaperUserId || landscaperEmail
      ? { userId: landscaperUserId, reachable: !!landscaperEmail }
      : null,
    isTestJob: isTestJobRecord(job as { is_test_data?: boolean | null; customer_name?: string | null }),
  });

  const excerpt = ctx.messageText ? ctx.messageText.slice(0, 140) : null;
  const records: EmailRecord[] = [];
  const payloads: Array<{ kind: string; intended_to: string; subject: string }> = [];

  const participantEmailFor = (role: "client" | "landscaper") =>
    role === "client" ? clientEmail : landscaperEmail;
  const participantNameFor = (role: "client" | "landscaper") =>
    role === "client"
      ? ((job.customer_name as string) || clientProfile?.full_name || "there")
      : (landscaperProfile?.full_name || "there");

  for (const role of plan.participantRecipients) {
    const intended = participantEmailFor(role);
    if (!intended) continue;
    const subject = `New message about your GreenScape Lux job ${jobRef}`;
    payloads.push({ kind: "participant", intended_to: intended, subject });
    await sendEmail({
      kind: "participant",
      intendedTo: intended,
      from: role === "landscaper" ? FROM_SUPPORT : FROM_NO_REPLY,
      replyTo: role === "landscaper" ? REPLY_TO_OPERATOR : REPLY_TO_CLIENT,
      subject,
      html: jobMessageNotificationTemplate({
        name: participantNameFor(role),
        senderName,
        jobRef,
        serviceLabel,
        excerpt,
        dashboardUrl: `${SITE_URL}/${role === "landscaper" ? "landscaper-dashboard" : "client-dashboard"}`,
      }),
      test,
      records,
    });
  }

  if (plan.alertAdmin) {
    const subject = `New job message on ${jobRef} — ${ctx.senderRole} posted`;
    payloads.push({ kind: "admin_alert", intended_to: ADMIN_ALERT_EMAIL, subject });
    await sendEmail({
      kind: "admin_alert",
      intendedTo: ADMIN_ALERT_EMAIL,
      from: FROM_NO_REPLY,
      replyTo: REPLY_TO,
      subject,
      html: jobMessageAdminAlertTemplate({
        jobRef,
        senderName,
        senderRole: ctx.senderRole,
        serviceLabel,
        excerpt,
        adminUrl: `${SITE_URL}/admin/messages`,
      }),
      test,
      records,
    });
  }

  return {
    ok: true,
    test,
    message_id: ctx.messageId,
    job_id: ctx.jobId,
    job_ref: jobRef,
    sender_role: ctx.senderRole,
    plan: {
      participant_recipients: plan.participantRecipients,
      alert_admin: plan.alertAdmin,
      any_email: plan.anyEmail,
      reason: plan.reason,
    },
    payloads,
    emails: records,
  };
}

serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: cors(origin) });
  }

  // Only the DB trigger (service role key from Vault) and operator test
  // invocations (same key) may call this function — it sends email.
  const auth = req.headers.get("Authorization") || "";
  if (auth !== `Bearer ${serverConfig.supabaseServiceRoleKey}`) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: cors(origin) });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const test = body.mode === "test";

    if (test && body.simulate && typeof body.simulate === "object") {
      const sim = body.simulate as Record<string, unknown>;
      const jobId = String(sim.job_id || "");
      if (!jobId) throw new Error("simulate.job_id is required");
      const { data: job } = await supabase
        .from("jobs")
        .select("client_id, client_user_id, assigned_to, landscaper_id")
        .eq("id", jobId)
        .maybeSingle();
      if (!job) throw new Error(`job not found: ${jobId}`);
      const senderRole = String(sim.sender_role || "client");
      let senderId = typeof sim.sender_id === "string" ? sim.sender_id : "";
      if (!senderId) {
        if (senderRole === "landscaper") {
          senderId = (job.assigned_to as string) || "";
        } else if (senderRole === "admin") {
          const { data: admins } = await supabase
            .from("profiles")
            .select("id")
            .eq("role", "admin")
            .limit(1);
          senderId = (admins?.[0]?.id as string) || "";
        } else {
          senderId = (job.client_user_id as string) || (job.client_id as string) || "";
        }
      }
      const out = await processMessage(
        {
          messageId: null,
          jobId,
          senderId,
          senderRole,
          messageText: typeof sim.message === "string" ? sim.message : "[TEST] simulated job message",
        },
        true,
      );
      return new Response(JSON.stringify({ ...out, simulated: true }), { status: 200, headers: cors(origin) });
    }

    const messageId = (body.messageId as string) || (body.message_id as string) || "";
    if (!messageId) throw new Error("messageId is required");
    const { data: msg, error: msgErr } = await supabase
      .from("job_messages")
      .select("id, job_id, sender_id, sender_role, message")
      .eq("id", messageId)
      .maybeSingle();
    if (msgErr || !msg) throw new Error(`job message not found: ${messageId}`);
    const out = await processMessage(
      {
        messageId: msg.id as string,
        jobId: msg.job_id as string,
        senderId: msg.sender_id as string,
        senderRole: msg.sender_role as string,
        messageText: (msg.message as string) || "",
      },
      test,
    );
    return new Response(JSON.stringify(out), { status: 200, headers: cors(origin) });
  } catch (error) {
    console.error("[job-message-notify] function error:", error);
    return new Response(JSON.stringify({ error: String(error) }), { status: 500, headers: cors(origin) });
  }
});
