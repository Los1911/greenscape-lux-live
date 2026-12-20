// GSL Conference Room backend access control. PREVIEW, not deployed.
// Carlos-only: verifies caller JWT email server-side before any action.
// Actions: invite/reset return a one-time Supabase Auth action link to
// Carlos authenticated UI only (clipboard), never stored/emailed/logged.
// Revoke bans auth user + deactivates actor + revokes API tokens.
// Restore unbans + reactivates. Service role stays server-side.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ACTORS: Record<string, string> = {
  muse: 'muse@agents.greenscapelux.com',
  dot: 'dot@agents.greenscapelux.com',
  astra: 'astra@agents.greenscapelux.com',
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const authHeader = req.headers.get('Authorization') || '';
  const caller = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const { data: userData } = await caller.auth.getUser();
  if (userData.user?.email?.toLowerCase() !== 'cmatthews@greenscapelux.com') {
    return json({ error: 'Carlos only' }, 403);
  }
  const { action, actor_slug } = await req.json().catch(() => ({}));
  const email = ACTORS[actor_slug];
  if (!email || !['invite','reset','revoke','restore'].includes(action)) {
    return json({ error: 'Invalid action or actor' }, 400);
  }
  const admin = createClient(url, service);
  const { data: actor } = await admin.from('internal_actors')
    .select('id, auth_user_id').eq('slug', actor_slug).single();
  if (!actor) return json({ error: 'Actor not seeded' }, 404);

  if (action === 'invite' || action === 'reset') {
    const type = action === 'invite' && !actor.auth_user_id ? 'invite' : 'recovery';
    const { data, error } = await admin.auth.admin.generateLink({
      type, email,
      options: { data: { gsl_access: 'conference_room_only', gsl_actor: actor_slug } },
    });
    if (error) return json({ error: error.message }, 500);
    if (data.user?.id && !actor.auth_user_id) {
      await admin.from('internal_actors').update({ auth_user_id: data.user.id, active: true }).eq('id', actor.id);
    }
    await admin.from('internal_audit_log').insert({
      action: `access_${action}_link_created`, entity: 'internal_actors', entity_id: actor.id,
      metadata: { actor_slug, link_stored: false },
    });
    return json({ ok: true, action_link: data.properties?.action_link });
  }
  if (!actor.auth_user_id) return json({ error: 'No auth user linked yet' }, 409);
  const ban = action === 'revoke';
  const { error } = await admin.auth.admin.updateUserById(actor.auth_user_id, {
    ban_duration: ban ? '876000h' : 'none',
  });
  if (error) return json({ error: error.message }, 500);
  await admin.from('internal_actors').update({ active: !ban }).eq('id', actor.id);
  if (ban) {
    await admin.from('internal_api_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .eq('actor_id', actor.id).is('revoked_at', null);
  }
  await admin.from('internal_audit_log').insert({
    action: ban ? 'access_revoked' : 'access_restored',
    entity: 'internal_actors', entity_id: actor.id, metadata: { actor_slug },
  });
  return json({ ok: true, action });
});
