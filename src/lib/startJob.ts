import { supabase } from "@/lib/supabase";

/**
 * Manual Start Job via the landscaper_start_job RPC (SECURITY DEFINER).
 *
 * Why not a direct jobs UPDATE: landscaper_id is the landscapers table PK
 * (not the auth uid) and RLS has no landscaper UPDATE policy on jobs, so the
 * old direct update matched 0 rows. PostgREST reports no error for a 0-row
 * update, so the UI toasted success and then silently reverted on refresh.
 * The RPC validates assignment + status server-side and raises a clear
 * message on failure, which callers must surface in a toast.
 */
export async function startJob(jobId: string): Promise<{ startedAt: string }> {
  const { data, error } = await supabase.rpc("landscaper_start_job", {
    p_job_id: jobId,
  });

  if (error) {
    throw new Error(error.message || "Failed to start job");
  }
  if (!data || (data as { status?: string }).status !== "active") {
    throw new Error("Job did not start. Please refresh and try again.");
  }

  return { startedAt: (data as { started_at: string }).started_at };
}
