import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const r = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// Dec 22, 2026: admin Partner Requests panel was incomplete vs the data
// model. The backend RPCs existed (convert, payment recording) but the
// panel never called them, and partner-uploaded photos were invisible.
const panel = r('src/components/admin/AdminPartnerRequestsPanel.tsx');

// 1. Convert-to-job bridge is wired to its RPC and shows converted state.
assert(panel.includes("rpc('gsl_partner_convert_to_job'"), 'convert RPC not wired in admin panel');
assert(panel.includes('Converted to job'), 'converted state not shown in admin panel');
assert(panel.includes('already_converted'), 'idempotent convert result not handled');

// 2. Prepay recording is wired to its RPC with the full status set.
assert(panel.includes("rpc('gsl_admin_record_partner_payment'"), 'payment RPC not wired in admin panel');
for (const s of ['not_requested','link_sent','paid','failed','refunded','waived'])
  assert(panel.includes(`'${s}'`), `payment status ${s} missing from panel`);

// 3. Partner-submitted photos render via signed URLs from the private bucket.
assert(panel.includes('photo_paths') && panel.includes('createSignedUrls') && panel.includes("from('quote-photos')"),
  'partner photos not rendered via signed URLs');

// 4. Proof images preview, not just URL text fields.
assert(panel.includes('alt="Before proof"') && panel.includes('alt="After proof"'), 'proof previews missing');

// 5. Contact + consent + claim state visible; urgency is flagged, phone tappable.
assert(panel.includes('tel:') && panel.includes('mailto:'), 'tappable contact links missing');
assert(panel.includes('SMS consent') && panel.includes('Unclaimed guest request'), 'consent/claim state missing');
assert(panel.includes('URGENT: within 48 hours'), 'urgency badge missing');

// 6. Queue is triageable: status counts, filter, and search exist.
assert(panel.includes('Status filter') && panel.includes('type="search"'), 'filter/search missing');

// 7. Mobile/tablet rule: 44px targets and responsive grids (no md-only squeeze).
assert(panel.includes('min-h-[44px]'), '44px targets missing');
assert(panel.includes('sm:grid-cols-2 lg:grid-cols-4'), 'responsive edit grid missing');
assert(!panel.includes('grid md:grid-cols-4'), 'old md:grid-cols-4 squeeze returned');

console.log('admin-partner-requests-panel.test.mjs OK');
