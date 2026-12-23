import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const r = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// Dec 22, 2026 (late) — Carlos phone screenshots showed REAL overflow in
// the admin dashboard that the static audit missed. Regression guards:

// 1. Landscaper approval card warning text ran off the right edge: the
//    blockers line was a fixed-height (h-10) flex row with no wrap
//    constraint. It must wrap as a min-w-0 break-words span, top-aligned.
const toggle = r('src/components/admin/LandscaperApprovalToggle.tsx');
assert(!toggle.includes('text-amber-600 text-sm h-10'), 'approval warning fixed-height row returned');
assert(toggle.includes('break-words whitespace-normal'), 'approval warning wrap missing');
assert(toggle.includes('w-full min-w-0 max-w-full'), 'approval card min-w-0 guard missing');

// 2. Approval panel checklist + "Not dispatch-ready: ..." line must wrap.
const approval = r('src/components/admin/LandscaperApprovalPanel.tsx');
assert(approval.includes('break-words whitespace-normal'), 'approval panel wrap missing');

// 3. Admin layout <main> is a flex child: without min-w-0 its content
//    min-content width pushed cards past the phone viewport.
const layout = r('src/components/admin/layout/AdminLayout.tsx');
assert(layout.includes('flex-1 w-full min-w-0 max-w-full overflow-x-hidden'), 'admin main min-w-0 guard missing');

// 4. Job photo stats chips: 4th/5th chip sat offscreen in a min-w-max
//    scroll row. They must wrap in a grid on phone widths.
const photos = r('src/components/admin/AdminJobPhotoReview.tsx');
assert(!photos.includes('min-w-max'), 'photo stats min-w-max scroll row returned');
assert(photos.includes('grid grid-cols-3') && photos.includes('sm:grid-cols-5'), 'photo stats wrap grid missing');
// Status badge text was truncated to "completed ..." at max-w-[80px].
assert(!photos.includes('max-w-[80px]'), 'photo status badge truncation returned');
assert(photos.includes("replace(/_/g, ' ')"), 'photo status badge full label missing');

// 5. Landscaper performance table: columns compressed/cut at 360-430px
//    because the table had no min width inside its scroll container and
//    the scroll container could not constrain (no min-w-0). Table keeps
//    min-w-[680px] so overflow-x-auto scrolls; wrapper carries min-w-0.
const perf = r('src/components/admin/PerformanceAnalyticsDashboard.tsx');
assert(perf.includes('min-w-[680px]'), 'performance table min width missing');
assert(perf.includes('overflow-x-auto max-w-full min-w-0'), 'performance table scroll guard missing');

console.log('admin-mobile-overflow tests passed');
