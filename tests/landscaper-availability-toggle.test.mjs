import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');

// Quick Status must show the full status label, never "Availa...".
// (Toggle logic itself is confirmed working by Carlos, Dec 22, 2026 —
// this test guards only the label rendering.)
const quick = read('src/components/landscaper/QuickStatusSnapshot.tsx');
assert.match(quick, /value: isAvailable \? 'Available' : 'Offline'/, 'Quick Status reads isAvailable');
assert.match(quick, /subValue: isAvailable \? 'Accepting jobs' : 'Not accepting'/, 'Quick Status sublabel reads isAvailable');
assert.doesNotMatch(quick, /font-bold \$\{stat\.valueColor\} truncate/, 'status value must not be truncated');
assert.match(quick, /whitespace-normal break-words/, 'status value wraps in full');

console.log('landscaper-availability-toggle: all assertions passed');
