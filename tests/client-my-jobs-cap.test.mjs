import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');
const section = read('src/components/client/MyJobsSection.tsx');

// Carlos, Dec 22, 2026: the client dashboard My Jobs list rendered all 21
// jobs in full on the home view (run-on page). It must default to the most
// recent 5 with a "View all jobs" expansion.
assert.match(section, /const RECENT_JOBS_LIMIT = 5;/,
  'recent jobs cap must be 5');
assert.match(section, /const \[showAllJobs, setShowAllJobs\] = useState\(false\);/,
  'list must start collapsed');
assert.match(section, /const visibleOtherJobs = showAllJobs \? otherJobs : otherJobs\.slice\(0, RECENT_JOBS_LIMIT\);/,
  'collapsed view must slice the history list to the recent cap');
assert.match(section, /\{visibleOtherJobs\.map\(/,
  'history list must render the capped array, not the full array');
assert.doesNotMatch(section, /\{otherJobs\.map\(/,
  'history list must not render the uncapped array directly');
assert.match(section, /View all jobs \(\{otherJobs\.length\}\)/,
  'expansion control must offer View all jobs with the total count');
assert.match(section, /Show less/,
  'expanded view must offer a Show less collapse');
assert.match(section, /aria-expanded=\{showAllJobs\}/,
  'toggle must expose aria-expanded');

// Jobs are fetched newest first, so the slice is the most recent jobs.
assert.match(section, /\.order\('created_at', \{ ascending: false \}\)/,
  'jobs query must stay newest-first so the cap shows the most recent');

// Priced (action-required) jobs keep their own always-visible section and
// the header count still reflects the full job count (Jobs Overview counts
// are computed in JobsOverviewSection and are untouched by this change).
assert.match(section, /\{pricedJobs\.map\(/,
  'priced jobs section must still render in full');
assert.match(section, /\{jobs\.length\}/,
  'header badge must still show the full job count');

console.log('client-my-jobs-cap: all assertions passed');
