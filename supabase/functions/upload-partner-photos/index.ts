// upload-partner-photos: attach property photos to a guest partner quote request.
// PREVIEW ONLY — deploy only with Carlos approval:
//   supabase functions deploy upload-partner-photos --no-verify-jwt
// Guests call this after gsl_partner_quote_request succeeds. That RPC returns
// boolean only, so authorization = matching request email + most recent
// partner_quote_requests row for that email inside a 24h window (same
// capability pattern as upload-quote-photos). Service role writes storage +
// photo_paths; guests get no direct storage access. Files land in the
// PRIVATE quote-photos bucket under partner/<request_id>/.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

const MAX_PHOTOS = 6;
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"],
  ["image/heic", "heic"], ["image/heif", "heif"],
]);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return json({ success: false, error: "Server not configured" }, 500);
    const admin = createClient(url, serviceKey);

    const form = await req.formData();
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    const files = form.getAll("photos").filter((f): f is File => f instanceof File);
    if (!email) return json({ success: false, error: "Missing email" }, 400);
    if (files.length === 0 || files.length > MAX_PHOTOS)
      return json({ success: false, error: `Send 1-${MAX_PHOTOS} photos` }, 400);
    for (const f of files) {
      if (!ALLOWED.has(f.type)) return json({ success: false, error: `Unsupported type ${f.type}` }, 400);
      if (f.size === 0 || f.size > MAX_BYTES) return json({ success: false, error: "Photo too large (10MB max)" }, 400);
    }

    const { data: row, error: qErr } = await admin
      .from("partner_quote_requests")
      .select("id,email,photo_paths,created_at")
      .eq("email", email)
      .gte("created_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    if (qErr || !row) return json({ success: false, error: "Recent partner request not found for this email" }, 404);

    const existing: string[] = Array.isArray(row.photo_paths) ? row.photo_paths : [];
    if (existing.length + files.length > 12)
      return json({ success: false, error: "Max 12 photos per partner request" }, 400);

    const paths: string[] = [];
    for (const f of files) {
      const path = `partner/${row.id}/${crypto.randomUUID()}.${ALLOWED.get(f.type)}`;
      const { error: upErr } = await admin.storage.from("quote-photos")
        .upload(path, f, { contentType: f.type, upsert: false });
      if (upErr) return json({ success: false, error: "Upload failed", uploaded: paths }, 500);
      paths.push(path);
    }
    const { error: updErr } = await admin.from("partner_quote_requests")
      .update({ photo_paths: [...existing, ...paths] }).eq("id", row.id);
    if (updErr) {
      await admin.storage.from("quote-photos").remove(paths);
      return json({ success: false, error: "Could not record photos" }, 500);
    }
    return json({ success: true, uploaded: paths.length, photo_paths: [...existing, ...paths] });
  } catch (_e) {
    return json({ success: false, error: "Unexpected error" }, 500);
  }
});
