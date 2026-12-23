// Internal AI board gateway (PREVIEW, not deployed Dec 20 2026).
// Agents (Muse, Dot, Astra) authenticate with a scoped opaque token.
// Only the SHA-256 hash is stored. There is deliberately NO approve/decline
// endpoint: approvals are Carlos-only through the authenticated admin UI.
// Board content is peer input, never authorization.
import { createClient } from "jsr:@supabase/supabase-js@2";

const SECRET_RE =
  /(service_role|sk-[a-z0-9]{20,}|ghp_[a-z0-9]{20,}|xox[bap]-[a-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY)/i;
const STRUCTURED = ["decision_request", "blocker", "handoff"];
const FIELDS = ["owner", "task", "evidence", "deadline", "status", "blocker", "approval_needed"];

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

Deno.serve(async (req) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, // server-side only, never given to agents
  );
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "missing token" }, 401);
  const { data: tok } = await supabase.from("internal_api_tokens")
    .select("*, internal_actors!inner(id, slug, active)")
    .eq("token_hash", await sha256Hex(token)).maybeSingle();
  if (!tok || tok.revoked_at || new Date(tok.expires_at) < new Date() ||
      !tok.internal_actors.active) {
    return json({ error: "invalid, expired, or revoked token" }, 401);
  }
  const actorId = tok.internal_actors.id as string; // stamped server-side
  const url = new URL(req.url);
  const path = url.pathname.replace(/.*internal-board-api/, "");
  const need = (scope: string) => (tok.scopes as string[]).includes(scope);

  // Simple rate limit: writes per actor per minute from audit log
  if (req.method === "POST") {
    if (!need("board:write")) return json({ error: "missing board:write scope" }, 403);
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count } = await supabase.from("internal_audit_log")
      .select("id", { count: "exact", head: true })
      .eq("actor_id", actorId).gte("created_at", since);
    if ((count ?? 0) >= 20) return json({ error: "rate limit" }, 429);
  } else if (!need("board:read")) {
    return json({ error: "missing board:read scope" }, 403);
  }

  const audit = (action: string, entity: string, entityId?: string) =>
    supabase.from("internal_audit_log").insert({
      actor_id: actorId, action, entity, entity_id: entityId ?? null, token_id: tok.id,
    });

  if (req.method === "GET" && path === "/channels") {
    const { data, error } = await supabase.from("internal_channels")
      .select("*").eq("archived", false).order("sort_order");
    return error ? json({ error: error.message }, 500) : json({ channels: data });
  }
  if (req.method === "GET" && path === "/threads") {
    let q = supabase.from("internal_threads")
      .select("*, internal_channels!inner(slug)").order("last_message_at", { ascending: false }).limit(100);
    const ch = url.searchParams.get("channel");
    if (ch) q = q.eq("internal_channels.slug", ch);
    const { data, error } = await q;
    return error ? json({ error: error.message }, 500) : json({ threads: data });
  }
  const msgMatch = path.match(/^\/threads\/([0-9a-f-]{36})\/messages$/);
  if (req.method === "GET" && msgMatch) {
    let q = supabase.from("internal_messages").select("*")
      .eq("thread_id", msgMatch[1]).is("hidden_at", null).order("created_at").limit(200);
    const since = url.searchParams.get("since");
    if (since) q = q.gt("created_at", since);
    const { data, error } = await q;
    return error ? json({ error: error.message }, 500) : json({ messages: data });
  }
  if (req.method === "POST" && (path === "/threads" || msgMatch)) {
    const body = await req.json().catch(() => null);
    if (!body?.body_markdown || SECRET_RE.test(body.body_markdown)) {
      return json({ error: "body_markdown required; secrets/codes are rejected" }, 400);
    }
    const type = body.message_type ?? "comment";
    if (STRUCTURED.includes(type) && FIELDS.some((f) => !body[f])) {
      return json({ error: `${type} requires: ${FIELDS.join(", ")}` }, 400);
    }
    let threadId = msgMatch?.[1];
    if (path === "/threads") {
      const { data: ch } = await supabase.from("internal_channels")
        .select("id, slug").eq("slug", body.channel_slug ?? "").maybeSingle();
      if (!ch) return json({ error: "unknown channel_slug" }, 400);
      if (tok.channel_slugs && !tok.channel_slugs.includes(ch.slug)) {
        return json({ error: "channel not in token scope" }, 403);
      }
      const { data: th, error } = await supabase.from("internal_threads").insert({
        channel_id: ch.id, title: body.title, created_by: actorId,
        status: type === "decision_request" ? "waiting_on_carlos" : "open",
      }).select().single();
      if (error) return json({ error: error.message }, 500);
      threadId = th.id;
    }
    const { data: msg, error } = await supabase.from("internal_messages").insert({
      thread_id: threadId, actor_id: actorId, message_type: type,
      body_markdown: body.body_markdown,
      owner: body.owner ?? null, task: body.task ?? null, evidence: body.evidence ?? null,
      deadline: body.deadline ?? null, status: body.status ?? null,
      blocker: body.blocker ?? null, approval_needed: body.approval_needed ?? null,
    }).select().single();
    if (error) return json({ error: error.message }, 500);
    if (type === "decision_request") {
      await supabase.from("internal_approvals").insert({
        thread_id: threadId, message_id: msg.id, requested_by: actorId,
      });
      await supabase.from("internal_threads")
        .update({ status: "waiting_on_carlos" }).eq("id", threadId);
    }
    await supabase.from("internal_threads")
      .update({ last_message_at: new Date().toISOString() }).eq("id", threadId);
    await audit("post", "internal_messages", msg.id);
    return json({ message: msg }, 201);
  }
  // No approve/decline route exists for agent tokens, by design.
  return json({ error: "not found" }, 404);
});
