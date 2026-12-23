import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');

// SiteChrome dashboard variant must not render the public Header/Footer.
const chrome = read('src/components/SiteChrome.tsx');
assert.match(chrome, /variant\?: 'site' \| 'dashboard'/, 'SiteChrome needs a dashboard variant');
assert.match(chrome, /!isDashboard && <Header \/>/, 'dashboard variant must skip the public Header');
assert.match(chrome, /!isDashboard && <Footer \/>/, 'dashboard variant must skip the public Footer');

// Authenticated dashboards use the dashboard variant.
for (const page of ['src/pages/LandscaperDashboardV2.tsx', 'src/pages/LandscaperEarnings.tsx', 'src/pages/PartnerDashboard.tsx']) {
  assert.match(read(page), /<SiteChrome variant="dashboard">/, `${page} must use the dashboard chrome variant`);
  assert.doesNotMatch(read(page), /<SiteChrome>/, `${page} must not use the public site chrome`);
}

// Public pages keep the default site chrome (marketing header stays).
for (const page of ['src/pages/Partners.tsx', 'src/pages/Professionals.tsx', 'src/pages/AboutUs.tsx']) {
  assert.match(read(page), /<SiteChrome>/, `${page} should keep the public site chrome`);
}

// Header itself never shows the lane nav on dashboard routes (defense in depth).
const header = read('src/components/Header.tsx');
assert.match(header, /isDashboardRoute/, 'Header must detect dashboard routes');
assert.match(header, /showLaneNav = showNavigation && !isDashboardRoute/, 'lane nav must be suppressed on dashboard routes');
assert.match(header, /Realtors &amp; PMs/, 'public header keeps the Realtors & PMs link on public pages');
assert.match(header, />\s*Landscapers\s*<\/Link>/, 'public header keeps the Landscapers link on public pages');

// Dashboard variant must not stack the site container wrapper on top of each
// dashboard's own container (double 16px/side phone inset made the landscaper
// dashboard look small/narrow, Dec 22, 2026).
assert.match(chrome, /isDashboard \? \(\s*children/, 'dashboard variant must render children without the site container wrapper');

// Landscaper dashboard uses the same full-width container and phone type
// scale as the client dashboard.
const landscaper = read('src/pages/LandscaperDashboardV2.tsx');
assert.match(landscaper, /max-w-screen-xl mx-auto px-4 sm:px-6 lg:px-8/, 'landscaper dashboard container must match client dashboard width');
assert.match(landscaper, /text-xl sm:text-2xl font-bold text-emerald-300/, 'vendor header name must be text-xl on phones');
assert.match(landscaper, /py-3 rounded-lg text-sm font-medium/, 'mobile tabs must be text-sm, not text-xs');
const overview = read('src/pages/landscaper-dashboard/OverviewPanel.tsx');
assert.match(overview, /text-2xl sm:text-3xl font-bold text-white tracking-tight/, 'greeting must be text-2xl on phones');

console.log('dashboard-nav-leak.test.mjs: all assertions passed');
