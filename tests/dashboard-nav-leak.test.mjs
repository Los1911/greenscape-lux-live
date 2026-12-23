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

console.log('dashboard-nav-leak.test.mjs: all assertions passed');
