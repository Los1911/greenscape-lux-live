// Smart Monitoring finish static checks (Dec 22, 2026).
// Guards the defects found in SMART_MONITORING_FINISH: webhook loggers must
// write webhook_logs.data (not the nonexistent payload column), must record
// received/processed/error, the panel must treat zero edge telemetry as
// not_monitored, probe payments by a real column, and expose cron + alerts.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

for (const fn of ['stripe-webhook', 'stripe-connect-webhook']) {
  const src = read(`supabase/functions/${fn}/index.ts`);
  assert.ok(!/webhook_logs'\)\.insert\(\{[^}]*payload/s.test(src), `${fn}: still inserts payload into webhook_logs`);
  assert.ok(src.includes("status: 'received'"), `${fn}: missing received status write`);
  assert.ok(src.includes("status: 'processed'"), `${fn}: missing processed status write`);
  assert.ok(src.includes("status: 'error'"), `${fn}: missing error status write`);
  assert.ok(src.includes('data: event'), `${fn}: must store event in data column`);
  assert.ok(src.includes('edge_function_errors'), `${fn}: must write edge error telemetry`);
  console.log(`PASS ${fn} webhook logging`);
}

const panel = read('src/components/admin/SystemHealthMonitor.tsx');
assert.ok(!panel.includes(".select('count')"), 'panel: payments count probe is back');
assert.ok(panel.includes("functionErrorCount === 0") && panel.includes("'not_monitored'"), 'panel: zero telemetry must be not_monitored');
assert.ok(panel.includes('gsl_cron_health'), 'panel: missing cron health RPC');
assert.ok(panel.includes('gsl_ack_monitoring_alert'), 'panel: missing Carlos-only ack path');
assert.ok(panel.includes('monitoring_alerts'), 'panel: missing alerts list');
console.log('PASS SystemHealthMonitor honesty + cron + alerts');

const sql = read('supabase/migrations/20261222_monitoring_alerts.sql');
for (const needle of ['monitoring_alerts', 'gsl_scan_monitoring_alerts', 'gsl_cron_health', 'gsl_ack_monitoring_alert', "monitoring-alerts-scan", 'gsl_is_admin()']) {
  assert.ok(sql.includes(needle), `migration missing ${needle}`);
}
console.log('PASS monitoring alerts migration');
console.log('RESULT: ALL PASS');
