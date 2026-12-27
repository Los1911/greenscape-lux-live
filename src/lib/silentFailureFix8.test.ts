import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

// Source-level wiring guards for the Dec 26, 2026 silent-failure audit
// fixes #4 (ghost job-acceptance-notification), #7 (decoy
// send-job-notification), #8 ([DEV] seed control in the client panel),
// and #3 (RPC completion notifications migration). These fail if the
// dead affordances ever creep back in.

describe('fix #4 — NewRequests accept notifies through the real path', () => {
  const page = readFileSync('src/pages/NewRequests.tsx', 'utf8');

  it('no longer invokes the function that never existed', () => {
    expect(page).not.toContain("invoke('job-acceptance-notification'");
    expect(page).not.toContain('invoke("job-acceptance-notification"');
  });

  it('invokes notify-job-event with the job_assigned targets payload', () => {
    expect(page).toContain("invoke('notify-job-event'");
    expect(page).toContain("event: 'job_assigned'");
    expect(page).toContain('Landscaper Assigned');
    expect(page).toContain('Job Accepted');
  });
});

describe('fix #7 — send-job-notification is retired', () => {
  it('its repo folder is gone', () => {
    expect(existsSync('supabase/functions/send-job-notification/index.ts')).toBe(false);
  });

  it('nothing in src invokes it', () => {
    const { execSync } = require('node:child_process') as typeof import('node:child_process');
    // Built dynamically so this guard does not match its own source.
    const slug = ['send-job', 'notification'].join('-');
    const out = execSync(
      `grep -rn "functions.invoke('${slug}'" src/ --include='*.ts' --include='*.tsx' | grep -v '\\.test\\.' || true`,
      { encoding: 'utf8' },
    );
    expect(out.trim()).toBe('');
  });
});

describe('fix #8 — no dev seeding control in the client payment panel', () => {
  const panel = readFileSync('src/pages/client-dashboard/PaymentHistoryPanel.tsx', 'utf8');

  it('the seed handler and its UI are removed', () => {
    expect(panel).not.toContain('seed-billing-transaction');
    expect(panel).not.toContain('handleSeedTestTransaction');
    expect(panel).not.toContain('Seed Test Billing Transaction');
  });
});

describe('fix #3 — completion notification migration', () => {
  const sql = readFileSync('supabase/migrations/20261226_rpc_completion_notifications.sql', 'utf8');

  it('landscaper_complete_job fires the job-execution completion payloads', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.landscaper_complete_job');
    expect(sql).toContain('notify-job-event');
    expect(sql).toContain("'job_completed'");
    expect(sql).toContain('notify-admin-activity');
    expect(sql).toContain("'job_completed_pending_review'");
    expect(sql).toContain('net.http_post');
  });

  it('the review request fires on the completed transition, guarded', () => {
    expect(sql).toContain('trg_gsl_review_request_on_completed');
    expect(sql).toContain('send-review-request');
    // job-execution admin_approve already sends it when approved_by is set
    expect(sql).toContain('NEW.approved_by IS NOT NULL');
    // exactly-once claim
    expect(sql).toContain('gsl_review_request_claims');
    expect(sql).toContain('ON CONFLICT (job_id) DO NOTHING');
  });

  it('both notification blocks are exception-guarded', () => {
    const guards = sql.match(/EXCEPTION WHEN OTHERS THEN/g) || [];
    expect(guards.length).toBeGreaterThanOrEqual(2);
  });
});

describe('fix #1/#2 — payment notification log migration', () => {
  const sql = readFileSync('supabase/migrations/20261226_payment_notification_log.sql', 'utf8');

  it('creates the dedup table with a unique (kind, dedup_key) claim', () => {
    expect(sql).toContain('webhook_notification_log');
    expect(sql).toContain('UNIQUE (kind, dedup_key)');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
  });
});
