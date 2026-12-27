import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { Resend } from "resend";
import { landscaperWelcomeTemplate } from "../_shared/emailTemplates.ts";
import { serverConfig } from "../_shared/serverConfig.ts";

const ALLOW_ORIGINS = new Set(['https://greenscapelux.com', 'http://localhost:5173']);

function cors(origin?: string | null) {
  const allowed = origin && ALLOW_ORIGINS.has(origin) ? origin : 'https://greenscapelux.com';
  return {
    'Access-Control-Allow-Origin': allowed,
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-client-info, apikey, x-application-name',
    'Access-Control-Max-Age': '86400',
    'Content-Type': 'application/json'
  };
}


const resend = new Resend(serverConfig.resendApiKey);

async function storedWelcomeRef(email: string): Promise<string | null> {
  const url = Deno.env.get("SUPABASE_URL");
  const key = serverConfig.supabaseServiceRoleKey;
  if (!url || !key || key.startsWith("__________")) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${url}/rest/v1/landscapers?email=eq.${encodeURIComponent(email)}&select=welcome_ref`, {
        headers: { Authorization: `Bearer ${key}`, apikey: key },
      });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length && rows[0].welcome_ref) return rows[0].welcome_ref as string;
      }
    } catch { /* best-effort: the ref is for logging/support, not the send */ }
    // The profile record is created alongside this call at signup; one short
    // retry covers the ordering race. If no record exists yet, it mints its
    // own ref via the database trigger when it is created.
    if (attempt === 0) await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

serve(async (req) => {
  const origin = req.headers.get('origin');
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: cors(origin) });

  try {
    const { email, first_name, last_name, specialties } = await req.json();
    if (!email || !first_name || !last_name) {
      return new Response(JSON.stringify({ error: "Missing required fields" }), { status: 400, headers: cors(origin) });
    }
    // Optional trade ids (landscapers.specialties values). When present, the
    // welcome copy is catered to the operator's primary trade; when absent,
    // the generic template is used. Unknown ids are ignored by the template.
    const tradeIds = Array.isArray(specialties)
      ? specialties.filter((x: unknown) => typeof x === 'string').slice(0, 20)
      : undefined;

    const emailResult = await resend.emails.send({
      from: "GreenScape Lux <support.team@greenscapelux.com>",
      replyTo: "support.team@greenscapelux.com",
      to: [email],
      subject: "Welcome to GreenScape Lux — You're In!",
      html: landscaperWelcomeTemplate({ name: `${first_name} ${last_name}`, email, specialties: tradeIds })
    });

    if (emailResult.error) {
      console.error("Resend error:", emailResult.error);
      return new Response(JSON.stringify({ error: "Failed to send email" }), { status: 500, headers: cors(origin) });
    }

    // Backend-only welcome reference (Dec 25, 2026): minted once by a
    // database trigger when the landscaper record is created and stored on
    // that record as welcome_ref. This function only reads it back for the
    // API response/log; it never generates one, and the email no longer
    // carries it. A re-send returns the same stored ref.
    const welcomeRef = await storedWelcomeRef(email);

    return new Response(JSON.stringify({ message: "sent", welcomeRef }), { status: 200, headers: cors(origin) });
  } catch (error) {
    console.error("Function error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500, headers: cors(origin) });
  }
});