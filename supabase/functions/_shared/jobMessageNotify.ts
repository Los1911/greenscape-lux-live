// ═══════════════════════════════════════════════════════════════════════
// JOB MESSAGE EMAIL ALERTS — decision planner (Dec 26, 2026).
//
// Pure decision logic for the job-message-notify Edge Function. Given a
// freshly inserted job_messages row (plus facts the caller resolved from
// the database), decide WHO gets an email. Kept pure and shared so the
// rules are unit-tested (src/lib/jobMessageNotify.test.ts) and the Edge
// Function stays a thin resolve-and-send shell.
//
// Why this exists: job messaging notified nobody outside the app. The
// in-app trigger inserted a notifications row for the other participant
// and stopped there — no email, no SMS, no push — and the admin was
// never a recipient at all. A paying client's August 2026 messages sat
// unanswered for months because of exactly this shape of failure.
//
// Rules:
//  1. Human roles only: 'client', 'landscaper', 'admin'. Any other role
//     ('system' or anything future) never emails — reason 'system_role'.
//  2. sender_role='admin' is only human when the sender is a GENUINE
//     admin (admin profile or allowlisted admin email). The
//     cancel/reschedule RPCs insert canned rows labeled 'admin' with the
//     REQUESTING user (client/landscaper) as sender_id — those are
//     system rows and never email — reason 'nonhuman_admin_row'.
//  3. Test jobs never email (codebase convention, shared with
//     reminder-engine and send-job-notification: is_test_data === true
//     or customer_name starting with TEST) — reason 'test_job'.
//  4. The other participant is emailed: client→landscaper,
//     landscaper→client. A genuine admin post emails BOTH participants
//     (an admin update on a job is rare and usually schedule-critical).
//  5. The admin is alerted on every client or landscaper message, even
//     when there is no other participant to email — the admin alert is
//     the safety net that makes a thread impossible to miss entirely.
//     An admin's own post does not alert the admin.
// ═══════════════════════════════════════════════════════════════════════

export type JobMessageParticipantRole = "client" | "landscaper";

export interface JobMessageParticipant {
  userId: string | null;
  /** True when the participant can actually be emailed (account id or a job-level email on file). */
  reachable: boolean;
}

export interface JobMessagePlanInput {
  senderRole: string;
  /** Only meaningful for senderRole='admin': profile role is admin, or the sender email is an allowlisted admin email (mirrors public.gsl_is_admin()). */
  senderIsGenuineAdmin: boolean;
  senderId: string;
  client: JobMessageParticipant | null;
  landscaper: JobMessageParticipant | null;
  isTestJob: boolean;
}

export type JobMessagePlanReason =
  | "ok"
  | "system_role"
  | "nonhuman_admin_row"
  | "test_job"
  | "no_participant";

export interface JobMessagePlan {
  /** Participant roles to email about the new message. */
  participantRecipients: JobMessageParticipantRole[];
  /** Email the admin alert address (client/landscaper posts only). */
  alertAdmin: boolean;
  /** True when at least one email should be sent. */
  anyEmail: boolean;
  reason: JobMessagePlanReason;
}

const HUMAN_ROLES = new Set(["client", "landscaper", "admin"]);

export function planJobMessageNotifications(input: JobMessagePlanInput): JobMessagePlan {
  const none = (reason: JobMessagePlanReason): JobMessagePlan => ({
    participantRecipients: [],
    alertAdmin: false,
    anyEmail: false,
    reason,
  });

  if (!HUMAN_ROLES.has(input.senderRole)) return none("system_role");
  if (input.senderRole === "admin" && !input.senderIsGenuineAdmin) return none("nonhuman_admin_row");
  if (input.isTestJob) return none("test_job");

  const recipients: JobMessageParticipantRole[] = [];
  const addIfReachable = (role: JobMessageParticipantRole, p: JobMessageParticipant | null) => {
    if (p && p.reachable && p.userId !== input.senderId) recipients.push(role);
  };

  if (input.senderRole === "client") {
    addIfReachable("landscaper", input.landscaper);
  } else if (input.senderRole === "landscaper") {
    addIfReachable("client", input.client);
  } else {
    // Genuine admin post: both participants are "the other side".
    addIfReachable("client", input.client);
    addIfReachable("landscaper", input.landscaper);
  }

  const alertAdmin = input.senderRole === "client" || input.senderRole === "landscaper";
  const anyEmail = recipients.length > 0 || alertAdmin;
  return {
    participantRecipients: recipients,
    alertAdmin,
    anyEmail,
    reason: anyEmail ? "ok" : "no_participant",
  };
}

/** Codebase test-job convention (reminder-engine, send-job-notification, src/lib/jobExceptions.ts). */
export function isTestJobRecord(job: { is_test_data?: boolean | null; customer_name?: string | null } | null): boolean {
  if (!job) return false;
  return job.is_test_data === true || /^TEST\b/i.test(job.customer_name || "");
}
