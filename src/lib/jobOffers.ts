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
 * Out of V1 on purpose: offer timeouts and automatic advancement to the
 * next operator after a decline. See DECLINE_BUILD_RESULTS.md.
 * ============================================================================
 */

export const JOB_OFFER_STATUSES = [
  "offered",
  "assigned",
  "accepted",
  "declined",
  "completed",
] as const;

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
 */
export function canBeOffered(
  history: Pick<JobOffer, "landscaper_id" | "status">[],
  landscaperId: string,
): boolean {
  return !history.some((row) => row.landscaper_id === landscaperId);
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
  return data as JobOffer;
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
    decline_reason: (row.decline_reason as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
  }));
}
