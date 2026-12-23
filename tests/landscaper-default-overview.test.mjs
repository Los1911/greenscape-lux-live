import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');
const dash = read('src/pages/LandscaperDashboardV2.tsx');

// Fresh entry to /landscaper-dashboard must land on the Overview tab:
// the index route redirects to /overview instead of rendering in place,
// and any unknown subpath falls back to Overview instead of a blank panel.
assert.match(dash, /<Route path="" element=\{<Navigate to="overview" replace \/>\} \/>/,
  'index route must redirect to overview');
assert.match(dash, /<Route path="\*" element=\{<Navigate to="overview" replace \/>\} \/>/,
  'unknown subpaths must fall back to overview');
assert.match(dash, /<Route path="overview" element=\{<OverviewPanel/,
  'overview route must render the Overview panel');

// Tab state is derived from the URL only and defaults to overview.
assert.match(dash, /return 'overview';/, 'getCurrentTab must default to overview');
assert.doesNotMatch(dash, /localStorage\.(get|set)Item\([^)]*[Tt]ab/,
  'no persisted tab may override the Overview default');
assert.doesNotMatch(dash, /sessionStorage\.(get|set)Item\([^)]*[Tt]ab/,
  'no session persisted tab may override the Overview default');

// Every login flow sends landscapers to the bare dashboard path,
// which the index redirect then lands on Overview.
for (const page of [
  'src/components/auth/UnifiedPortalAuth.tsx',
  'src/components/auth/UnifiedAuthPage.tsx',
  'src/components/auth/SimpleProtectedRoute.tsx',
]) {
  assert.match(read(page), /'\/landscaper-dashboard'/, `${page} must route landscapers to the dashboard root`);
}

console.log('landscaper-default-overview: all assertions passed');
