import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const r = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// Dec 22, 2026 mobile/tablet audit regressions:
// 1. The <=375px blanket grid collapse in mobile-optimizations.css forced
//    every grid to one column at 360px, breaking the landscaper mobile
//    tab bar, profile tab lists, and photo/stat grids. It must stay gone.
const css = r('src/styles/mobile-optimizations.css');
assert(!/\[class\*="grid-cols"\]\s*\{\s*grid-template-columns:\s*1fr/.test(css), 'blanket grid collapse rule returned');

// 2. Textareas must render at 16px so iOS Safari does not zoom on focus
//    at 390/430px (ui/input.tsx already does this; textarea lagged).
const textarea = r('src/components/ui/textarea.tsx');
assert(textarea.includes('text-base') && !textarea.includes('px-3 py-2 text-sm'), 'textarea font size regressed');

// 3. Conference Room login: 44px targets + 16px inputs at all widths.
const room = r('src/pages/ConferenceRoom.tsx');
assert(room.includes("min-h-[44px]") && room.includes('text-base'), 'conference room login targets regressed');

// 4. Board panel composer inputs: 16px + 44px; decision buttons 44px.
const panel = r('src/components/admin/InternalBoardPanel.tsx');
assert(panel.includes('text-base text-white') && panel.includes('min-h-[44px]'), 'board panel targets regressed');

// 5. Partner dashboard insight cards: 2-up on small/tablet portrait,
//    4-up only at lg (was md:grid-cols-4, squeezed at 768-1023px).
const dash = r('src/pages/PartnerDashboard.tsx');
assert(dash.includes('sm:grid-cols-2 lg:grid-cols-4') && !dash.includes('grid md:grid-cols-4'), 'partner insights grid regressed');

// 6. Quote form photo remove control: 44px hit area (was 24x24px).
const quote = r('src/pages/RequestServiceForm.tsx');
assert(quote.includes('h-11 w-11') && !quote.includes('rounded-full w-6 h-6'), 'photo remove target regressed');

console.log('mobile-tablet-ux tests passed');
