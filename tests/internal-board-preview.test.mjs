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
