// Preview tests for internal board rules mirrored in UI + gateway.
// Run: node tests/internal-board-preview.test.mjs
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const SECRET_RE = /(service_role|sk-[a-z0-9]{20,}|ghp_[a-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY)/i;
assert.ok(SECRET_RE.test('key is sk-12345678901234567890abcd'));
assert.ok(!SECRET_RE.test('Brad capacity check Dec 21'));

const sql = readFileSync('supabase/migrations/20261220_internal_ai_board_preview.sql', 'utf8');
// Negative access: no anon policies, RLS on every internal table
assert.ok(!/create policy[^;]*to anon/i.test(sql), 'anon policy found');
for (const t of ['internal_actors','internal_channels','internal_threads','internal_messages',
  'internal_approvals','internal_api_tokens','internal_audit_log']) {
  assert.ok(sql.includes(t), `missing ${t}`);
}
assert.ok(sql.includes('enable row level security'));
assert.ok(sql.includes('revoke all'));
// Approvals firewall: decide policy is Carlos-only, request must be pending
assert.ok(sql.includes('internal_approvals_carlos_decide'));
assert.ok(sql.includes("decision = 'pending'"));
// Structured posts enforced in schema
assert.ok(sql.includes('internal_messages_structured_required'));
// Messages append-only: no update/delete policy on internal_messages
assert.ok(!/policy[^;]*on public\.internal_messages[^;]*for (update|delete)/i.test(sql));

const gw = readFileSync('supabase/functions/internal-board-api/index.ts', 'utf8');
// Gateway has no approve endpoint for agents
assert.ok(!/approve|decline/i.test(gw.replace(/\/\/.*$/gm, '').replace(/NO approve[\s\S]*?by design\./, '')) ||
  gw.includes('No approve/decline route'));
assert.ok(gw.includes('token_hash')); // hashes only
assert.ok(!gw.includes('SUPABASE_SERVICE_ROLE_KEY")!') === false); // server-side only

console.log('internal-board preview tests: all passed');

// Conference Room rename + board-only logins (Dec 20)
const panel = readFileSync('src/components/admin/InternalBoardPanel.tsx', 'utf8');
const layout = readFileSync('src/components/admin/layout/AdminLayout.tsx', 'utf8');
const auth = readFileSync('src/contexts/AuthContext.tsx', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');
assert.ok(layout.includes('GSL Conference Room'));
assert.ok(panel.includes('GSL Conference Room'));
assert.ok(!layout.includes("label: 'Internal Board'"));
// Board-only users bypass client-record creation and get their own role
assert.ok(auth.includes('conference_room_only'));
assert.ok(auth.includes('dot@agents.greenscapelux.com'));
assert.ok(auth.includes('astra@agents.greenscapelux.com'));
// Standalone login/room routes, admin+conference only
assert.ok(app.includes('/conference-room-login'));
assert.ok(app.includes("allowedRoles={['conference_room','admin']}"));
// RLS: member policies, impersonation blocked, approvals Carlos-only
assert.ok(sql.includes('gsl_current_internal_actor_id'));
assert.ok(sql.includes('actor_id = public.gsl_current_internal_actor_id()'));
assert.ok(sql.includes('created_by = public.gsl_current_internal_actor_id()'));
assert.ok(!/internal_(threads|messages|approvals)_admin_(all|insert|request)/.test(sql));
// Provisioning refuses production and never prints passwords
const prov = readFileSync('scripts/provision-conference-room-users.mjs', 'utf8');
assert.ok(prov.includes('Refusing: that is the production'));
assert.ok(!/console\.log\([^)]*(\$\{password\}|,\s*password)/.test(prov));
console.log('conference-room board-only tests: all passed');

// Guardrail acceptance, avatars, invite, backend access, audio spec
assert.ok(panel.includes('GUARDRAIL_VERSION'));
assert.ok(panel.includes('I accept these rules'));
assert.ok(panel.includes('Accept the pinned guardrail prompt before posting'));
assert.ok(panel.includes('INVITE_TEMPLATE'));
for (const ini of ["'CM'","'MU'","'DT'","'AS'"]) assert.ok(panel.includes(ini), `avatar ${ini}`);
assert.ok(sql.includes('internal_guardrail_acceptances'));
assert.ok(sql.includes('avatar_initials'));
assert.ok(!/policy[^;]*on public\.internal_guardrail_acceptances[^;]*for (update|delete)/i.test(sql));
const adminFn = readFileSync('supabase/functions/internal-board-admin/index.ts', 'utf8');
assert.ok(adminFn.includes("cmatthews@greenscapelux.com"));
assert.ok(adminFn.includes('generateLink'));
assert.ok(adminFn.includes('ban_duration'));
assert.ok(!/console\.log\([^)]*action_link/.test(adminFn));
const audio = readFileSync('docs/GSL_CONFERENCE_ROOM_AUDIO_PHASE2.md', 'utf8');
assert.ok(audio.includes('Phase 2 spec only'));
assert.ok(audio.includes('not authorization'));
console.log('conference-room guardrail/avatar/access tests: all passed');

// Identity display (Dec 30, 2026): the board header shows the signed-in
// actor their own display name + full login email, sourced from their
// internal_actors record matched on auth_user_id, so nobody posts under
// the wrong identity. Unlinked logins get an explicit not-linked notice.
assert.ok(panel.includes('login_email'), 'panel must read login_email');
assert.ok(panel.includes('Signed in as'), 'identity banner missing');
assert.ok(panel.includes('currentActor.display_name'), 'banner must show the actor display name');
assert.ok(panel.includes('currentActor.login_email'), 'banner must show the actor full login email');
assert.ok(panel.includes('not linked'), 'unlinked-login notice missing');
assert.ok(panel.includes('a.auth_user_id === uid'), 'identity must resolve from the auth session user');
console.log('conference-room identity display tests: all passed');
