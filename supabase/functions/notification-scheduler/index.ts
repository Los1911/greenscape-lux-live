// RETIRED 2026-12-22 — scheduler consolidation (fix-all workstream B).
//
// This function previously sent its own 24h appointment reminders, duplicating
// the canonical hourly `reminder-engine`, which already covers quote follow-ups,
// 24h service reminders, and day-of reminders with atomic claim columns
// (service_reminder_24h_sent_at / service_reminder_dayof_sent_at) plus SMS and
// notification dedup keys. Two senders = double reminders at launch.
//
// The old implementation was also broken and dishonest:
//   * Its PostgREST embeds `profiles!jobs_client_id_fkey` and
//     `profiles!jobs_landscaper_id_fkey` do not exist — jobs.client_id FKs to
//     clients(id) and jobs.landscaper_id FKs to landscapers(id); there is no
//     FK from jobs to profiles, and profiles has `full_name`, not `name`.
//     The query errored on every run.
//   * It selected `jobs.address`, a column that does not exist.
//   * It incremented `sent` without checking the unified-email response, and
//     returned HTTP 200 with success:true even when sends failed.
//   * The pg_cron job named `daily-insurance-compliance` POSTed here daily;
//     pg_cron marked it "succeeded" (that only means the pg_net request was
//     queued) while the pg_net response timed out at ~5s.
//
// Retirement contract: this function sends NOTHING. Any caller gets an
// explicit HTTP 410 with an error payload pointing at the canonical engine,
// so stale cron jobs or manual calls fail loudly instead of silently
// double-sending. The production cron job that called this function is
// removed by supabase/migrations/20261222_scheduler_consolidation.sql
// (prepared, pending approval — see FIXALL_SCHEDULER_SQL_2026-12-22.sql).
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"

const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-application-name' }

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  return new Response(
    JSON.stringify({
      success: false,
      error: 'notification-scheduler is retired. Appointment reminders are sent by reminder-engine (hourly cron). This function sends nothing.',
      retired: true,
      canonical: 'reminder-engine',
    }),
    { status: 410, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  )
})
