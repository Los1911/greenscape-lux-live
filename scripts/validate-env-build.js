#!/usr/bin/env node
/**
 * Pre-build environment validation (Dec 14, 2026).
 *
 * Run by .github/workflows/env-validation.yml, which passes:
 *   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_STRIPE_PUBLIC_KEY,
 *   SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET,
 *   RESEND_API_KEY
 *
 * Real values live in Vercel (client vars) and Supabase function secrets
 * (server vars), not GitHub Actions secrets, so a missing value here is a
 * warning, not a failure. This script fails only on values that are present
 * but malformed/placeholder, and on .env.example drift: it must list the 7
 * client vars and must never name a secret key.
 * Values are never printed.
 */
const fs = require('fs');
const path = require('path');

const CLIENT_VARS = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
  'VITE_SUPABASE_FUNCTIONS_URL',
  'VITE_SITE_URL',
  'VITE_APP_ENV',
  'VITE_STRIPE_PUBLISHABLE_KEY',
  'VITE_GOOGLE_MAPS_API_KEY',
];

// Vars the workflow passes into this process. VITE_STRIPE_PUBLIC_KEY is the
// workflow's (legacy) name for the Stripe publishable key.
const WORKFLOW_VARS = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
  'VITE_STRIPE_PUBLIC_KEY',
  'VITE_STRIPE_PUBLISHABLE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'RESEND_API_KEY',
];

const SECRET_NAME = /(SERVICE_ROLE|SECRET|RESEND_API_KEY|PRIVATE)/;
const PLACEHOLDER = /(your[-_]|placeholder|example\.com|invalid-url|changeme|xxx)/i;

let failures = 0;
const fail = (msg) => { failures += 1; console.error(`FAIL: ${msg}`); };
const warn = (msg) => console.warn(`WARN: ${msg}`);
const ok = (msg) => console.log(`OK: ${msg}`);

// 1. .env.example must document exactly the client vars, no secrets.
const examplePath = path.join(process.cwd(), '.env.example');
if (!fs.existsSync(examplePath)) {
  fail('.env.example not found');
} else {
  const names = fs.readFileSync(examplePath, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => l.split('=')[0].trim());
  for (const v of CLIENT_VARS) {
    if (!names.includes(v)) fail(`.env.example missing ${v}`);
  }
  for (const n of names) {
    if (!n.startsWith('VITE_') || SECRET_NAME.test(n)) {
      fail(`.env.example must not list secret/non-client var ${n}`);
    }
  }
  if (!failures) ok('.env.example lists the 7 client vars, no secrets');
}

// 2. Workflow-passed vars: warn if absent (managed in Vercel/Supabase),
//    fail if present but malformed or placeholder.
for (const v of WORKFLOW_VARS) {
  const value = process.env[v];
  if (!value) {
    warn(`${v} not set in this environment (expected: managed in Vercel/Supabase)`);
    continue;
  }
  if (PLACEHOLDER.test(value)) {
    fail(`${v} looks like a placeholder`);
    continue;
  }
  if (v.endsWith('_URL')) {
    try {
      const u = new URL(value);
      if (u.protocol !== 'https:') fail(`${v} must be https`);
      else ok(`${v} is a valid https URL`);
    } catch {
      fail(`${v} is not a valid URL`);
    }
  } else if (value.length < 10) {
    fail(`${v} is suspiciously short`);
  } else {
    ok(`${v} present (value not printed)`);
  }
}

if (failures) {
  console.error(`Environment validation failed: ${failures} problem(s)`);
  process.exit(1);
}
console.log('Environment validation passed');
