import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const r = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// Dec 27, 2026: Comms Safety Net v1 — one board for every inbound
// channel (Carlos approved after the compiled recommendation + gates).
// v1 is read-only: intake + ownership + overdue flags. No sending.

const migration = r('supabase/migrations/20261227_comms_board.sql');
const panel = r('src/components/admin/CommsBoardPanel.tsx');
const layout = r('src/components/admin/layout/AdminLayout.tsx');
const lib = r('src/lib/commsBoard.ts');

// 1. Data model: items + manual lanes, admin-only RLS, suggestion-only match.
assert(migration.includes('CREATE TABLE IF NOT EXISTS public.comms_board_items'), 'board items table missing');
assert(migration.includes('CREATE TABLE IF NOT EXISTS public.comms_manual_lanes'), 'manual lanes table missing');
assert(migration.includes('suggested_match_id uuid REFERENCES public.comms_board_items'), 'suggested match column missing');
assert(migration.includes('UNIQUE (source_channel, source_ref)'), 'per-source dedupe key missing');
assert((migration.match(/public\.gsl_is_admin\(\)\) WITH CHECK \(public\.gsl_is_admin\(\)\)/g) || []).length >= 2,
  'admin-only RLS policy missing on one of the board tables');

// 2. Automated intake exists ONLY for the two native channels, with
//    the PR #92 human gate and the codebase test gates.
assert(migration.includes('trg_gsl_comms_board_job_message'), 'job message trigger missing');
assert(migration.includes('trg_gsl_comms_board_quote'), 'quote trigger missing');
assert(migration.includes("NEW.sender_role NOT IN ('client', 'landscaper', 'admin')"), 'human gate missing');
assert(migration.includes('is_test_data'), 'job test gate missing');
assert(migration.includes('@example.com'), 'quote test gate missing');
assert(migration.includes('EXCEPTION WHEN OTHERS'), 'intake is not exception-guarded');

// 3. Aging: 4 business hours, Mon–Sat 08:00–20:00 ET, in SQL and TS alike.
assert(migration.includes('gsl_comms_business_deadline'), 'SQL deadline function missing');
assert(migration.includes("time '08:00'") && migration.includes("time '20:00'"), 'SQL business window missing');
assert(lib.includes('COMMS_AGING_BUSINESS_MINUTES = 240'), 'TS aging constant missing');
assert(lib.includes('America/New_York'), 'TS ET handling missing');

// 4. Overdue items surface through Smart Monitoring, on their own cron.
assert(migration.includes('gsl_scan_comms_overdue_alerts'), 'overdue scan missing');
assert(migration.includes('monitoring_alerts'), 'scan does not write to monitoring_alerts');
assert(migration.includes("'comms-overdue-scan', '45 * * * *'"), 'overdue cron missing or moved');

// 5. Manual lanes are seeded for exactly the five ungated channels.
for (const ch of ['zoho_email', 'quo', 'facebook_messenger', 'instagram_dm', 'nextdoor'])
  assert(migration.includes(`'${ch}'`), `manual lane seed ${ch} missing`);

// 6. Panel: reads both tables, mark-checked stamps owner + timestamp,
//    status actions exist, and it never sends anything.
assert(panel.includes("from('comms_board_items')"), 'panel does not read board items');
assert(panel.includes("from('comms_manual_lanes')"), 'panel does not read manual lanes');
assert(panel.includes('last_checked_at') && panel.includes('last_checked_by'), 'mark-checked stamp incomplete');
assert(panel.includes('Mark checked'), 'mark checked action missing');
assert(panel.includes('Mark answered'), 'mark answered action missing');
assert(!panel.includes('send-email') && !panel.includes('functions.invoke'), 'panel must never send');

// 7. Panel: filters by channel and status.
assert(panel.includes('Channel filter') && panel.includes('Status filter'), 'board filters missing');

// 8. Mobile/tablet rule: 44px targets, card list on small screens,
//    table only inside a horizontal scroller on md+.
assert(panel.includes('min-h-[44px]'), '44px targets missing');
assert(panel.includes('md:hidden'), 'mobile card list missing');
assert(panel.includes('hidden md:block overflow-x-auto'), 'table is not inside a scroller');
assert(panel.includes('sm:grid-cols-2 lg:grid-cols-3'), 'responsive lane grid missing');
assert(!panel.includes('grid md:grid-cols-4'), 'old md:grid-cols-4 squeeze returned');

// 9. The board lives in the admin console next to the Conference Room.
assert(layout.includes("{ id: 'comms-board', label: 'Comms Board'"), 'comms board nav item missing');
assert(layout.includes("activeSection === 'comms-board' && <CommsBoardPanel />"), 'comms board section not rendered');

console.log('comms-board.test.mjs OK');
