// upload-quote-photos: attach property photos to an existing quote request.
// NOT YET DEPLOYED. Deploy only with Carlos approval:
//   supabase functions deploy upload-quote-photos --no-verify-jwt
// Guests call this after create-quote-and-job-public returns a quoteId.
// Authorization = quoteId + matching email on the quote (capability check),
// rate-limited by max photos per quote. Service role writes storage + rows;
// guests get no direct storage access.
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
    const quoteId = String(form.get("quote_id") ?? "");
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    const files = form.getAll("photos").filter((f): f is File => f instanceof File);
    if (!/^[0-9a-f-]{36}$/i.test(quoteId) || !email)
      return json({ success: false, error: "Missing quote_id or email" }, 400);
    if (files.length === 0 || files.length > MAX_PHOTOS)
      return json({ success: false, error: `Send 1-${MAX_PHOTOS} photos` }, 400);
    for (const f of files) {
      if (!ALLOWED.has(f.type)) return json({ success: false, error: `Unsupported type ${f.type}` }, 400);
      if (f.size === 0 || f.size > MAX_BYTES) return json({ success: false, error: "Photo too large (10MB max)" }, 400);
    }

    const { data: quote, error: qErr } = await admin
      .from("quote_requests").select("id,email,photo_paths,created_at")
      .eq("id", quoteId).single();
    if (qErr || !quote) return json({ success: false, error: "Quote not found" }, 404);
    if (String(quote.email).trim().toLowerCase() !== email)
      return json({ success: false, error: "Email does not match quote" }, 403);
    // Only accept photos shortly after submission.
    if (Date.now() - new Date(quote.created_at).getTime() > 24 * 3600 * 1000)
      return json({ success: false, error: "Photo upload window closed" }, 410);
    const existing: string[] = quote.photo_paths ?? [];
    if (existing.length + files.length > MAX_PHOTOS)
      return json({ success: false, error: `Max ${MAX_PHOTOS} photos per quote` }, 400);

    const paths: string[] = [];
    for (const f of files) {
      const path = `${quoteId}/${crypto.randomUUID()}.${ALLOWED.get(f.type)}`;
      const { error: upErr } = await admin.storage.from("quote-photos")
        .upload(path, f, { contentType: f.type, upsert: false });
      if (upErr) return json({ success: false, error: "Upload failed", uploaded: paths }, 500);
      const { error: rowErr } = await admin.from("quote_request_photos").insert({
        quote_request_id: quoteId, storage_path: path,
        file_name: f.name.slice(0, 200), content_type: f.type, size_bytes: f.size,
      });
      if (rowErr) { await admin.storage.from("quote-photos").remove([path]);
        return json({ success: false, error: "Could not record photo", uploaded: paths }, 500); }
      paths.push(path);
    }
    await admin.from("quote_requests")
      .update({ photo_paths: [...existing, ...paths] }).eq("id", quoteId);
    return json({ success: true, uploaded: paths.length, photo_paths: [...existing, ...paths] });
  } catch (e) {
    return json({ success: false, error: "Unexpected error" }, 500);
  }
});
