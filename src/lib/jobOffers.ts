import { supabase } from "@/lib/supabase";

/**
 * ============================================================================
 * JOB OFFERS AND DECLINE — OFFER MECHANIC V1 (Jan 1, 2027)
 * ============================================================================
 *
 * Migration: supabase/migrations/20270101_job_offer_decline.sql
 * Finding it closes: STEP4_DRILL_RESULTS.md — the tree had no decline
 * mechanic. The UI decline handlers only filtered local React state, and
 * the 'declined' value in the job_assignments status CHECK was dead
 * schema that no code ever wrote.
 *
 * The offer is a job_assignments row:
 *   offered  -> a live offer to one operator (gate checked at offer time)
 *   accepted -> the operator took it; the jobs row is assigned through the
 *               jobs_dispatch_ready_gate trigger, which checks the
 *               receiving operator's blockers again at assignment time
 *   declined -> recorded with responded_at and an optional reason; the job
 *               is back in the available pool, and the row itself excludes
 *               that operator from ever being offered that job again
 *   assigned / completed keep their pre existing meanings (rows written by
 *   older paths such as autoAssignJob in src/utils/jobMatchingEngine.ts).
 *
 * The dispatch gate (gsl_dispatch_blockers) is the single source of
 * readiness: the offer and accept RPCs both call it and refuse with the
 * blocker named, in the guard trigger's wording. This module never writes
 * job_assignments or jobs directly; the RPCs are the only writers.
 *
 * Out of the decline V1 on purpose: automatic advancement to the next
 * operator after a decline. See DECLINE_BUILD_RESULTS.md. Offer
 * timeouts arrived with the offer clock (Jan 2, 2027):
 * supabase/migrations/20270102_job_offer_clock.sql sets expires_at at
 * offer time, the hourly gsl_expire_job_offers sweep writes the
 * 'expired' status, and a fresh offer reopens an expired row.
 * ============================================================================
 */

export const JOB_OFFER_STATUSES = [
  "offered",
  "assigned",
  "accepted",
  "declined",
  "completed",
  "expired",
] as const;

/**
 * The one config place for the offer response deadline on the client
 * side, in hours. SQL mirror: public.gsl_offer_ttl_hours() in
 * supabase/migrations/20270102_job_offer_clock.sql, which is the value
 * the database actually enforces.
 */
export const OFFER_TTL_HOURS = 24;

export type JobOfferStatus = (typeof JOB_OFFER_STATUSES)[number];

export function isJobOfferStatus(value: unknown): value is JobOfferStatus {
  return (
    typeof value === "string" &&
    (JOB_OFFER_STATUSES as readonly string[]).includes(value)
  );
}

export interface JobOffer {
  id: string;
  job_id: string;
  landscaper_id: string;
  status: JobOfferStatus;
  assigned_at: string | null;
  offered_at: string | null;
  responded_at: string | null;
  expires_at: string | null;
  decline_reason: string | null;
  notes: string | null;
}

/** An offer the operator can still answer. */
export function isOpenOffer(offer: Pick<JobOffer, "status">): boolean {
  return offer.status === "offered";
}

/**
 * Whether this operator may be offered this job, judged from the offer
 * history alone. The database enforces the same rules inside
 * gsl_offer_job; this mirror lets the UI skip a call it knows will fail.
 * A declined row excludes the operator for good, and any live row
 * (offered, assigned, accepted, completed) means the pair is settled.
 * An expired row does not block: a fresh offer reopens that row in
 * gsl_offer_job (offer clock, Jan 2, 2027).
 */
export function canBeOffered(
  history: Pick<JobOffer, "landscaper_id" | "status">[],
  landscaperId: string,
): boolean {
  return !history.some(
    (row) => row.landscaper_id === landscaperId && row.status !== "expired",
  );
}

/**
 * True when an open offer has passed its response deadline. A null
 * deadline never expires, matching the sweep and the accept guard in
 * the database. The database stays the enforcer; this mirror is for
 * display and for skipping calls that are known to fail.
 */
export function isOfferExpired(
  offer: Pick<JobOffer, "status" | "expires_at">,
  now: Date = new Date(),
): boolean {
  if (offer.status === "expired") return true;
  if (offer.status !== "offered" || !offer.expires_at) return false;
  return new Date(offer.expires_at).getTime() <= now.getTime();
}

/** The operators who declined a job, in the order they declined. */
export function declinedBy(
  history: Pick<JobOffer, "landscaper_id" | "status" | "responded_at">[],
): string[] {
  return history
    .filter((row) => row.status === "declined")
    .sort((a, b) =>
      String(a.responded_at ?? "").localeCompare(String(b.responded_at ?? "")),
    )
    .map((row) => row.landscaper_id);
}

/** True when the refusal came from the dispatch gate, so the UI can show
 * the blocker wording as the reason instead of a generic failure. */
export function isDispatchBlockerRefusal(message: string): boolean {
  return message.includes("Operator not dispatch-ready:");
}

/* ------------------------------------------------------------------ */
/* Offer / accept notifications (Jan 1, 2027)                          */
/*                                                                     */
/* gsl_offer_job now writes the durable in app notification row       */
/* itself (20270101_job_offer_notification.sql). This client half is  */
/* the out of app fan out: after a successful RPC call it invokes     */
/* the deployed notify-job-event edge function with event             */
/* 'job_assigned' and a per recipient targets payload, modelled on    */
/* the accept flow in src/pages/NewRequests.tsx (lines 117 to 170).   */
/* Every notification step is wrapped: a lookup or invoke failure is  */
/* logged and swallowed, and can never fail the offer or the accept   */
/* that already succeeded in the database.                            */
/*                                                                     */
/* Accept coverage check (Jan 1, 2027): the only other accept path in */
/* the tree is NewRequests.tsx, which accepts by direct jobs UPDATE   */
/* (not through gsl_accept_job_offer) and already notifies the client */
/* itself. Nothing in the tree called acceptJobOffer before this      */
/* change, so RPC accepts notified nobody; notifyAcceptToClient      */
/* below covers the RPC path only and cannot double notify the       */
/* NewRequests path.                                                  */
/* ------------------------------------------------------------------ */

export interface JobEventNotifyTarget {
  user_id: string;
  role: "landscaper" | "client";
  title: string;
  message: string;
  link: string;
  metadata: Record<string, unknown>;
  phone?: string;
  sms_message?: string;
}

export type NotifyJobEventInvoke = (body: {
  event: "job_assigned";
  job_id: string;
  metadata: { targets: JobEventNotifyTarget[] };
}) => Promise<unknown>;

const defaultNotifyInvoke: NotifyJobEventInvoke = async (body) => {
  const { error } = await supabase.functions.invoke("notify-job-event", {
    body,
  });
  if (error) throw new Error(error.message || "notify-job-event failed");
};

/** Targets for an offer: the offered operator, naming the job. */
export function buildOfferNotificationTargets(input: {
  jobId: string;
  landscaperId: string;
  landscaperUserId: string | null | undefined;
  serviceName?: string | null;
}): JobEventNotifyTarget[] {
  if (!input.landscaperUserId) return [];
  const serviceName = input.serviceName || "service";
  return [
    {
      user_id: input.landscaperUserId,
      role: "landscaper",
      title: "New Job Offer",
      message: `You have been offered a job: ${serviceName}`,
      link: "/landscaper-dashboard/jobs",
      metadata: { job_id: input.jobId, landscaper_id: input.landscaperId },
    },
  ];
}

/** Targets for an RPC accept: the client, mirroring NewRequests.tsx. */
export function buildAcceptNotificationTargets(input: {
  jobId: string;
  landscaperId: string;
  clientUserId: string | null | undefined;
  serviceName?: string | null;
  customerPhone?: string | null;
}): JobEventNotifyTarget[] {
  if (!input.clientUserId) return [];
  const serviceName = input.serviceName || "service";
  const target: JobEventNotifyTarget = {
    user_id: input.clientUserId,
    role: "client",
    title: "Landscaper Assigned",
    message: `Assigned to ${serviceName}`,
    link: "/client-dashboard/jobs",
    metadata: { job_id: input.jobId, landscaper_id: input.landscaperId },
  };
  const phone = input.customerPhone?.trim();
  if (phone && phone.length >= 7) {
    target.phone = phone;
    target.sms_message = `GreenScape Lux: Landscaper assigned to your ${serviceName} job.`;
  }
  return [target];
}

async function invokeJobAssigned(
  jobId: string,
  targets: JobEventNotifyTarget[],
  invoke: NotifyJobEventInvoke,
): Promise<boolean> {
  if (targets.length === 0) return false;
  try {
    await invoke({
      event: "job_assigned",
      job_id: jobId,
      metadata: { targets },
    });
    return true;
  } catch (err) {
    console.warn("[jobOffers] notify-job-event failed:", err);
    return false;
  }
}

/**
 * Fire the offer notification for an already successful offer. Resolves
 * the operator's auth user and the job's service label, then invokes
 * notify-job-event. Returns whether a notification was sent; never
 * throws.
 */
export async function notifyOfferAssigned(
  jobId: string,
  landscaperId: string,
  invoke: NotifyJobEventInvoke = defaultNotifyInvoke,
): Promise<boolean> {
  try {
    const { data: landscaper } = await supabase
      .from("landscapers")
      .select("user_id")
      .eq("id", landscaperId)
      .maybeSingle();
    const { data: job } = await supabase
      .from("jobs")
      .select("service_name, service_type")
      .eq("id", jobId)
      .maybeSingle();
    const targets = buildOfferNotificationTargets({
      jobId,
      landscaperId,
      landscaperUserId: landscaper?.user_id,
      serviceName: job?.service_name || job?.service_type,
    });
    return await invokeJobAssigned(jobId, targets, invoke);
  } catch (err) {
    console.warn("[jobOffers] Offer notification failed:", err);
    return false;
  }
}

/**
 * Fire the client notification for an already successful RPC accept.
 * Same contract as notifyOfferAssigned: never throws.
 */
export async function notifyAcceptToClient(
  jobId: string,
  landscaperId: string,
  invoke: NotifyJobEventInvoke = defaultNotifyInvoke,
): Promise<boolean> {
  try {
    const { data: job } = await supabase
      .from("jobs")
      .select(
        "client_id, client_user_id, user_id, customer_phone, service_name, service_type",
      )
      .eq("id", jobId)
      .maybeSingle();
    const targets = buildAcceptNotificationTargets({
      jobId,
      landscaperId,
      clientUserId: job?.client_id || job?.client_user_id || job?.user_id,
      serviceName: job?.service_name || job?.service_type,
      customerPhone: job?.customer_phone,
    });
    return await invokeJobAssigned(jobId, targets, invoke);
  } catch (err) {
    console.warn("[jobOffers] Accept notification failed:", err);
    return false;
  }
}

/** Offer a job to one operator. Admin path; the RPC checks the gate. */
export async function offerJob(
  jobId: string,
  landscaperId: string,
): Promise<JobOffer> {
  const { data, error } = await supabase.rpc("gsl_offer_job", {
    p_job_id: jobId,
    p_landscaper_id: landscaperId,
  });
  if (error) throw new Error(error.message || "Failed to offer job");
  const row = data as JobOffer;
  // Out of app fan out only; the in app row is written by the RPC
  // itself. A notification failure never fails the offer.
  await notifyOfferAssigned(jobId, landscaperId);
  return row;
}

/** Accept an open offer. Assigns the job through the dispatch guard. */
export async function acceptJobOffer(
  jobId: string,
  landscaperId: string,
): Promise<JobOffer> {
  const { data, error } = await supabase.rpc("gsl_accept_job_offer", {
    p_job_id: jobId,
    p_landscaper_id: landscaperId,
  });
  if (error) throw new Error(error.message || "Failed to accept job offer");
  const row = data as JobOffer;
  if (row.status !== "accepted") {
    throw new Error("Offer did not accept. Please refresh and try again.");
  }
  // RPC accepts had no client notification (see the coverage check in
  // the notification section above); a failure here never fails the
  // accept that already landed.
  await notifyAcceptToClient(jobId, landscaperId);
  return row;
}

/**
 * Decline a job and record it. Works for a formal offer and for a job the
 * operator is declining straight from the available pool: either way the
 * RPC writes the 'declined' row that keeps the job from coming back to
 * this operator. Callers must surface a thrown error instead of hiding
 * the job locally, so a failed write never reads as a recorded decline.
 */
export async function declineJobOffer(
  jobId: string,
  landscaperId: string,
  reason?: string,
): Promise<JobOffer> {
  const { data, error } = await supabase.rpc("gsl_decline_job_offer", {
    p_job_id: jobId,
    p_landscaper_id: landscaperId,
    p_reason: reason ?? null,
  });
  if (error) throw new Error(error.message || "Failed to decline job");
  const row = data as JobOffer;
  if (row.status !== "declined") {
    throw new Error("Decline did not record. Please refresh and try again.");
  }
  return row;
}

/** Admin: full offer history for one job, oldest first. */
export async function jobOfferHistory(jobId: string): Promise<JobOffer[]> {
  const { data, error } = await supabase.rpc("gsl_job_offer_history", {
    p_job_id: jobId,
  });
  if (error) throw new Error(error.message || "Failed to load offer history");
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: row.assignment_id as string,
    job_id: row.job_id as string,
    landscaper_id: row.landscaper_id as string,
    status: row.status as JobOfferStatus,
    assigned_at: (row.assigned_at as string | null) ?? null,
    offered_at: (row.offered_at as string | null) ?? null,
    responded_at: (row.responded_at as string | null) ?? null,
    expires_at: (row.expires_at as string | null) ?? null,
    decline_reason: (row.decline_reason as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
  }));
}

/* ------------------------------------------------------------------ */
/* Admin offer overview (offer clock, Jan 2, 2027)                     */
/* ------------------------------------------------------------------ */

export interface AdminOfferOverviewRow {
  assignment_id: string;
  job_id: string;
  landscaper_id: string;
  operator_email: string | null;
  operator_business_name: string | null;
  job_service_name: string | null;
  job_customer_name: string | null;
  job_status: string | null;
  status: JobOfferStatus;
  offered_at: string | null;
  assigned_at: string | null;
  expires_at: string | null;
  responded_at: string | null;
}

/** Admin: open offers and recent expirations, from the gated RPC. */
export async function loadAdminOfferOverview(): Promise<
  AdminOfferOverviewRow[]
> {
  const { data, error } = await supabase.rpc("gsl_admin_offer_overview");
  if (error) throw new Error(error.message || "Failed to load offer overview");
  return (data ?? []) as AdminOfferOverviewRow[];
}
