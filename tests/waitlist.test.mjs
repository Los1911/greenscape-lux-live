import assert from 'node:assert'; import { readFileSync, existsSync } from 'node:fs';
const r = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// Nationwide waitlist (Dec 23, 2026): "open the map, not the market."
// Charlotte stays the only city GSL sells in. Every other city is
// waitlist capture only, reusing the existing expansion_waitlist table.

// 1. Route is registered and public (no auth wrapper).
const app = r('src/App.tsx');
assert(app.includes('path="/waitlist"') && app.includes("import Waitlist from './pages/Waitlist'"), 'waitlist route missing');

// 2. Page + form + homepage section exist.
assert(existsSync(new URL('../src/pages/Waitlist.tsx', import.meta.url)), 'Waitlist page missing');
assert(existsSync(new URL('../src/components/WaitlistForm.tsx', import.meta.url)), 'WaitlistForm missing');
assert(existsSync(new URL('../src/components/WaitlistCTA.tsx', import.meta.url)), 'WaitlistCTA missing');

// 3. The exact no-promise copy is on the page, the form, and the homepage section.
const disclaimer = 'Joining the waitlist is not a booking and promises no service date.';
for (const f of ['src/pages/Waitlist.tsx', 'src/components/WaitlistForm.tsx', 'src/components/WaitlistCTA.tsx']) {
  assert(r(f).includes(disclaimer), `disclaimer missing in ${f}`);
  assert(r(f).includes('Charlotte is live first'), `Charlotte-first copy missing in ${f}`);
}

// 4. Form captures both lanes and every required field into expansion_waitlist.
const form = r('src/components/WaitlistForm.tsx');
assert(form.includes("from('expansion_waitlist')"), 'form must write to expansion_waitlist');
for (const field of ['full_name', 'email', 'city', 'state', 'zip_code', 'lane']) {
  assert(form.includes(field), `form field missing: ${field}`);
}
assert(form.includes("'homeowner'") && form.includes("'operator'"), 'both lanes must exist');

// 5. No unproven claims anywhere in the waitlist surfaces.
//    ("insurance ... checks" process copy on the page is allowed; claims of
//    being licensed/insured/vetted or guarantees are not.)
const banned = [/we are (licensed|insured|vetted)/i, /licensed and insured/i, /guaranteed/i, /book now/i, /slots? available/i];
for (const f of ['src/pages/Waitlist.tsx', 'src/components/WaitlistForm.tsx', 'src/components/WaitlistCTA.tsx']) {
  const src = r(f);
  for (const re of banned) assert(!re.test(src), `banned claim ${re} in ${f}`);
}

// 6. Mobile/tablet rules (Dec 22, 2026): 44px+ targets, 16px inputs (text-base)
//    so iOS does not zoom, single column first, widened only at sm+.
assert(form.includes('min-h-[44px]') && form.includes('text-base'), 'form targets/type regressed');
assert(form.includes('grid-cols-1 sm:grid-cols-3'), 'city/state/ZIP grid must stack on phones');
const cta = r('src/components/WaitlistCTA.tsx');
assert(cta.includes('flex-col sm:flex-row') && cta.includes('min-h-[52px]'), 'homepage waitlist buttons regressed');

// 7. Visual lock: public chrome (black bg, animated ovals, header/footer with
//    logo + name) comes from SiteChrome, cards keep the teal/emerald fill.
const page = r('src/pages/Waitlist.tsx');
assert(page.includes('<SiteChrome>'), 'waitlist page must use SiteChrome');
assert(page.includes('from-teal-950'), 'card fill must stay teal/emerald per visual lock');

// 8. Homepage mounts the waitlist section.
const landing = r('src/pages/GreenScapeLuxLanding.tsx');
assert(landing.includes('<WaitlistCTA />'), 'homepage waitlist section missing');

// 9. Prerender snapshot exists for /waitlist.
assert(r('scripts/prerender-public.mjs').includes("'waitlist':"), 'prerender entry missing');

// 10. Prepared migration: additive columns + insert-only public policy,
//     and it must say it is not applied.
const mig = r('supabase/migrations/20261223_expansion_waitlist_nationwide.sql');
assert(mig.includes('NOT APPLIED'), 'migration must be marked not applied');
assert(mig.includes('ADD COLUMN IF NOT EXISTS city') && mig.includes('ADD COLUMN IF NOT EXISTS lane'), 'migration columns missing');
assert(mig.includes('FOR INSERT') && !/FOR SELECT/.test(mig), 'public policy must be insert only');

console.log('waitlist tests passed');
