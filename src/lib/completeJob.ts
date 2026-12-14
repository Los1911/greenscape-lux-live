import { supabase } from "@/lib/supabase";
/** Complete via landscaper_complete_job RPC (SECURITY DEFINER), like startJob.
 * Deployed-only job-execution edge fn failed silently for TEST override jobs. */
export async function completeJob(jobId: string, method = "manual_override") {
  const { data, error } = await supabase.rpc("landscaper_complete_job", { p_job_id: jobId, p_method: method });
  if (error) throw new Error(error.message || "Failed to complete job");
  if (!data || (data as any).status !== "completed_pending_review")
    throw new Error("Job did not complete. Please refresh and try again.");
  return data as { completed_at: string; status: string };
}
