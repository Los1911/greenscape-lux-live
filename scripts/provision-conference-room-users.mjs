#!/usr/bin/env node
// Provision Dot/Astra board-only logins in a STAGING Supabase project only.
// Run by Carlos in his own terminal. Passwords are typed hidden, sent only
// to the staging Auth Admin API, and never printed, logged, or written to disk.
//
// Required env (staging only):
//   STAGING_SUPABASE_URL=https://<staging-ref>.supabase.co
//   STAGING_SUPABASE_SERVICE_ROLE_KEY=<staging service role key>
// The known production project ref is refused outright.
import { spawnSync } from 'node:child_process';
import { readSync } from 'node:fs';

const PRODUCTION_REF = 'mwvcbedvnimabfwubazz';
const url = (process.env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const key = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
if (!url || !key) {
  console.error('Set STAGING_SUPABASE_URL and STAGING_SUPABASE_SERVICE_ROLE_KEY (staging only).');
  process.exit(1);
}
if (url.includes(PRODUCTION_REF)) {
  console.error('Refusing: that is the production Supabase project. Staging only.');
  process.exit(1);
}

function promptHidden(label) {
  process.stdout.write(label);
  spawnSync('stty', ['-echo'], { stdio: 'inherit' });
  let value = '';
  try {
    const buf = Buffer.alloc(1);
    while (true) {
      const bytes = readSync(0, buf, 0, 1, null);
      if (!bytes || buf[0] === 10 || buf[0] === 13) break;
      value += buf.toString('utf8', 0, bytes);
    }
  } finally {
    spawnSync('stty', ['echo'], { stdio: 'inherit' });
    process.stdout.write('\n');
  }
  return value;
}

async function api(path, options = {}) {
  const res = await fetch(`${url}${path}`, {
    ...options,
    headers: {
      apikey: key, Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json', ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  if (!res.ok) throw new Error(`${path} failed (${res.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`);
  return body;
}

const USERS = [
  { slug: 'dot', email: 'dot@agents.greenscapelux.com', name: 'Dot / T-1000' },
  { slug: 'astra', email: 'astra@agents.greenscapelux.com', name: 'Astra' },
];

for (const u of USERS) {
  const password = promptHidden(`Set password for ${u.email} (hidden, min 16 chars): `);
  if (password.length < 16) { console.error('Password too short. Aborting.'); process.exit(1); }
  const created = await api('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email: u.email, password, email_confirm: true,
      user_metadata: { gsl_access: 'conference_room_only', display_name: u.name },
      app_metadata: { gsl_access: 'conference_room_only' },
    }),
  });
  // Link the auth user to its Conference Room actor (service role, staging).
  await api(`/rest/v1/internal_actors?slug=eq.${u.slug}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ auth_user_id: created.id, login_email: u.email }),
  });
  console.log(`Created board-only login ${u.email} and linked actor ${u.slug}.`);
}
console.log('Done. Paste each password only into that assistant\u2019s own chat. Do not email it.');
