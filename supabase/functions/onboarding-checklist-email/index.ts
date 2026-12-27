import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { Resend } from "resend";
import { onboardingChecklistTemplate } from "../_shared/emailTemplates.ts";
import {
  computeOnboardingChecklist,
  CURRENT_VENDOR_AGREEMENT_VERSION,
  type OnboardingChecklistInput,
} from "../_shared/onboardingChecklist.ts";
import { serverConfig } from "../_shared/serverConfig.ts";

// ═══════════════════════════════════════════════════════════════════════
// ONBOARDING CHECKLIST DRIP — Dec 26, 2026 (Carlos: "make it a real
// check list"). Emails operators whose setup checklist is incomplete at
// day 2, day 5, and day 10 after signup. The email body is the REAL
// checklist, computed from the operator's live record at send time by the
// shared computation in _shared/onboardingChecklist.ts (the same logic
// the dashboard card renders).
//
// ENROLLMENT (hard rule): rows exist only in
// public.landscaper_onboarding_drip, which is populated by a database
// trigger on landscapers INSERT installed with this feature. Only
// records created after that deploy are ever enrolled — pre-existing
// operators (including Brad) are never emailed by this function.
//
// IDEMPOTENCY (reminder-engine discipline):
//   1. Atomic claim: UPDATE the stage's sent_at flag WHERE it IS NULL —
//      a stage is claimed at most once, even across concurrent runs.
//   2. If the send fails, the claim is released so the next run retries.
//   3. Completion is terminal: the moment the live checklist computes
//      complete, completed_at is stamped and no email is ever sent again.
// SCHEDULE: pg_cron 'onboarding-checklist-drip', hourly at :40, POSTs
// {source:'cron'} with the service-role key (vault), verify_jwt on.
//
// TEST MODE: {mode:'test', landscaper_id} or {mode:'test', simulate:{…}}
// sends ONE labeled [TEST] email to cmatthews@greenscapelux.com only and
// never reads or writes drip rows for sending decisions.
// ═══════════════════════════════════════════════════════════════════════

const SITE_URL = "https://greenscapelux.com";
const TEST_EMAIL = "cmatthews@greenscapelux.com";
const FROM = "GreenScape Lux <support.team@greenscapelux.com>";
const REPLY_TO = "support.team@greenscapelux.com";
const DAY_MS = 86400000;
const STAGES = [
  { n: 1, column: "stage1_sent_at", afterDays: 2 },
  { n: 2, column: "stage2_sent_at", afterDays: 5 },
  { n: 3, column: "stage3_sent_at", afterDays: 10 },
] as const;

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

const LANDSCAPER_FIELDS =
  "id, user_id, first_name, last_name, email, terms_accepted_at, stripe_payouts_enabled, " +
  "connect_payouts_enabled, stripe_connect_id, stripe_details_submitted, connect_details_submitted, " +
  "insurance_file, insurance_verified, insurance_expiration, insurance_expiry_date, " +
  "service_zip_codes, specialties, weekly_capacity, payout_override, payout_override_expires_at";

// Gather the live inputs for one landscaper record — the same fields the
// dashboard card gathers — then run the shared computation.
async function gatherChecklist(landscaper: Record<string, unknown>) {
  const userId = landscaper.user_id as string | null;
  const id = landscaper.id as string;
  let hasAgreementAcceptance = false;
  if (userId) {
    const { data } = await supabase
      .from("vendor_terms_acceptances")
      .select("id")
      .eq("user_id", userId)
      .eq("agreement_version", CURRENT_VENDOR_AGREEMENT_VERSION)
      .limit(1);
    hasAgreementAcceptance = !!(data && data.length > 0);
  }
  const { data: areaRows } = await supabase
    .from("landscaper_work_areas")
    .select("zip_code")
    .eq("landscaper_id", id);
  const input: OnboardingChecklistInput = {
    termsAcceptedAt: (landscaper.terms_accepted_at as string) ?? null,
    hasAgreementAcceptance,
    stripePayoutsEnabled: (landscaper.stripe_payouts_enabled as boolean) ?? null,
    connectPayoutsEnabled: (landscaper.connect_payouts_enabled as boolean) ?? null,
    stripeConnectId: (landscaper.stripe_connect_id as string) ?? null,
    stripeDetailsSubmitted: (landscaper.stripe_details_submitted as boolean) ?? null,
    connectDetailsSubmitted: (landscaper.connect_details_submitted as boolean) ?? null,
    insuranceFile: (landscaper.insurance_file as string) ?? null,
    insuranceVerified: (landscaper.insurance_verified as boolean) ?? null,
    insuranceExpiration:
      (landscaper.insurance_expiration as string) ?? (landscaper.insurance_expiry_date as string) ?? null,
    serviceZipCodes: (landscaper.service_zip_codes as string) ?? null,
    workAreaZips: (areaRows || []).map((r) => r.zip_code as string),
    specialties: (landscaper.specialties as string[]) ?? null,
    weeklyCapacity: (landscaper.weekly_capacity as number) ?? null,
    recordEmail: (landscaper.email as string) ?? null,
    payoutOverride: (landscaper.payout_override as boolean) ?? null,
    payoutOverrideExpiresAt: (landscaper.payout_override_expires_at as string) ?? null,
  };
  return computeOnboardingChecklist(input);
}

async function sendChecklistEmail(opts: {
  to: string;
  name: string;
  checklist: ReturnType<typeof computeOnboardingChecklist>;
  test: boolean;
}) {
  const items = opts.checklist.items.map((i) => ({ ...i, href: `${SITE_URL}${i.href}` }));
  const subject = `${opts.test ? "[TEST] " : ""}Finish your GreenScape Lux setup — ${opts.checklist.doneCount} of ${opts.checklist.totalCount} steps done`;
  const result = await resend.emails.send({
    from: FROM,
    replyTo: REPLY_TO,
    to: [opts.to],
    subject,
    html: onboardingChecklistTemplate({
      name: opts.name,
      items,
      doneCount: opts.checklist.doneCount,
      totalCount: opts.checklist.totalCount,
    }),
  });
  if (result.error) throw new Error(`Resend error: ${JSON.stringify(result.error)}`);
  return result;
}

async function runCron() {
  const summary = { scanned: 0, sent: 0, completed: 0, notDue: 0, errors: 0 };
  const { data: dripRows, error } = await supabase
    .from("landscaper_onboarding_drip")
    .select("id, landscaper_id, enrolled_at, stage1_sent_at, stage2_sent_at, stage3_sent_at")
    .is("completed_at", null)
    .order("enrolled_at", { ascending: true })
    .limit(100);
  if (error) throw new Error(`drip scan failed: ${error.message}`);

  const now = Date.now();
  for (const row of dripRows || []) {
    summary.scanned++;
    // Highest stage whose day threshold has passed and that is unsent.
    // Earlier unsent stages are superseded by it (stamped with the claim).
    const ageDays = (now - new Date(row.enrolled_at as string).getTime()) / DAY_MS;
    const due = STAGES.filter(
      (s) => ageDays >= s.afterDays && !(row as Record<string, unknown>)[s.column],
    );
    if (due.length === 0) {
      summary.notDue++;
      continue;
    }
    const stage = due[due.length - 1];

    const { data: lData, error: lErr } = await supabase
      .from("landscapers")
      .select(LANDSCAPER_FIELDS)
      .eq("id", row.landscaper_id)
      .maybeSingle();
    const landscaper = (lData ?? null) as unknown as Record<string, unknown> | null;
    if (lErr || !landscaper) {
      summary.errors++;
      console.error("[onboarding-drip] landscaper fetch failed", row.landscaper_id, lErr?.message);
      continue;
    }

    const checklist = await gatherChecklist(landscaper);
    if (checklist.complete) {
      await supabase
        .from("landscaper_onboarding_drip")
        .update({ completed_at: new Date().toISOString() })
        .eq("id", row.id)
        .is("completed_at", null);
      summary.completed++;
      continue;
    }

    // Atomic claim: stamp this stage (and any superseded earlier stages)
    // only where the stage flag is still NULL.
    const claim: Record<string, string> = {};
    const stamp = new Date().toISOString();
    for (const s of STAGES) {
      if (s.n <= stage.n && !(row as Record<string, unknown>)[s.column]) claim[s.column] = stamp;
    }
    const { data: claimed, error: cErr } = await supabase
      .from("landscaper_onboarding_drip")
      .update(claim)
      .eq("id", row.id)
      .is(stage.column, null)
      .select("id");
    if (cErr || !claimed || claimed.length === 0) continue; // lost the race

    try {
      await sendChecklistEmail({
        to: landscaper.email as string,
        name: `${landscaper.first_name ?? ""} ${landscaper.last_name ?? ""}`.trim() || "there",
        checklist,
        test: false,
      });
      summary.sent++;
    } catch (e) {
      // Release the claim so the next hourly run retries.
      const release: Record<string, null> = {};
      for (const k of Object.keys(claim)) release[k] = null;
      await supabase.from("landscaper_onboarding_drip").update(release).eq("id", row.id);
      summary.errors++;
      console.error("[onboarding-drip] send failed, claim released", row.landscaper_id, String(e));
    }
  }
  return summary;
}

async function runTest(body: Record<string, unknown>) {
  let checklist: ReturnType<typeof computeOnboardingChecklist>;
  let name = "TEST Operator";
  if (typeof body.landscaper_id === "string") {
    const { data: lData, error } = await supabase
      .from("landscapers")
      .select(LANDSCAPER_FIELDS)
      .eq("id", body.landscaper_id)
      .maybeSingle();
    const landscaper = (lData ?? null) as unknown as Record<string, unknown> | null;
    if (error || !landscaper) throw new Error("landscaper_id not found");
    checklist = await gatherChecklist(landscaper);
    name = `TEST — ${landscaper.first_name ?? ""} ${landscaper.last_name ?? ""}`.trim();
  } else if (body.simulate && typeof body.simulate === "object") {
    checklist = computeOnboardingChecklist(body.simulate as OnboardingChecklistInput);
    name = "TEST — Simulated Operator";
  } else {
    throw new Error("test mode needs landscaper_id or simulate");
  }
  await sendChecklistEmail({ to: TEST_EMAIL, name, checklist, test: true });
  return {
    message: "test sent",
    to: TEST_EMAIL,
    doneCount: checklist.doneCount,
    totalCount: checklist.totalCount,
    items: checklist.items.map((i) => ({ key: i.key, done: i.done, reason: i.reason })),
  };
}

serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: cors(origin) });
  }
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.mode === "test") {
      const out = await runTest(body);
      return new Response(JSON.stringify(out), { status: 200, headers: cors(origin) });
    }
    const summary = await runCron();
    return new Response(JSON.stringify({ message: "ok", ...summary }), { status: 200, headers: cors(origin) });
  } catch (error) {
    console.error("[onboarding-drip] function error:", error);
    return new Response(JSON.stringify({ error: String(error) }), { status: 500, headers: cors(origin) });
  }
});
