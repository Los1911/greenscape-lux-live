import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  isTestJobRecord,
  planJobMessageNotifications,
  type JobMessagePlanInput,
} from '../../supabase/functions/_shared/jobMessageNotify';
import {
  jobMessageAdminAlertTemplate,
  jobMessageNotificationTemplate,
} from '../../supabase/functions/_shared/emailTemplates';

const CLIENT_ID = '11111111-1111-1111-1111-111111111111';
const LAND_ID = '22222222-2222-2222-2222-222222222222';
const ADMIN_ID = '33333333-3333-3333-3333-333333333333';

const base: JobMessagePlanInput = {
  senderRole: 'client',
  senderIsGenuineAdmin: false,
  senderId: CLIENT_ID,
  client: { userId: CLIENT_ID, reachable: true },
  landscaper: { userId: LAND_ID, reachable: true },
  isTestJob: false,
};

describe('job message planner — human messages alert outside the app', () => {
  it('client post emails the landscaper and alerts the admin', () => {
    const plan = planJobMessageNotifications(base);
    expect(plan.participantRecipients).toEqual(['landscaper']);
    expect(plan.alertAdmin).toBe(true);
    expect(plan.anyEmail).toBe(true);
    expect(plan.reason).toBe('ok');
  });

  it('landscaper post emails the client and alerts the admin', () => {
    const plan = planJobMessageNotifications({ ...base, senderRole: 'landscaper', senderId: LAND_ID });
    expect(plan.participantRecipients).toEqual(['client']);
    expect(plan.alertAdmin).toBe(true);
    expect(plan.reason).toBe('ok');
  });

  it('genuine admin post emails both participants and does not alert the admin', () => {
    const plan = planJobMessageNotifications({
      ...base,
      senderRole: 'admin',
      senderIsGenuineAdmin: true,
      senderId: ADMIN_ID,
    });
    expect(plan.participantRecipients).toEqual(['client', 'landscaper']);
    expect(plan.alertAdmin).toBe(false);
    expect(plan.anyEmail).toBe(true);
  });

  it('client post with no landscaper assigned still alerts the admin (the safety net)', () => {
    const plan = planJobMessageNotifications({ ...base, landscaper: null });
    expect(plan.participantRecipients).toEqual([]);
    expect(plan.alertAdmin).toBe(true);
    expect(plan.anyEmail).toBe(true);
    expect(plan.reason).toBe('ok');
  });

  it('unreachable participant is not emailed, admin alert still fires', () => {
    const plan = planJobMessageNotifications({
      ...base,
      landscaper: { userId: LAND_ID, reachable: false },
    });
    expect(plan.participantRecipients).toEqual([]);
    expect(plan.alertAdmin).toBe(true);
  });

  it('the sender is never their own recipient', () => {
    const plan = planJobMessageNotifications({
      ...base,
      landscaper: { userId: CLIENT_ID, reachable: true },
    });
    expect(plan.participantRecipients).toEqual([]);
  });
});

describe('job message planner — system rows never email', () => {
  it("sender_role 'system' sends nothing", () => {
    const plan = planJobMessageNotifications({ ...base, senderRole: 'system', senderId: LAND_ID });
    expect(plan.anyEmail).toBe(false);
    expect(plan.reason).toBe('system_role');
  });

  it('any unknown role sends nothing', () => {
    const plan = planJobMessageNotifications({ ...base, senderRole: 'automation', senderId: LAND_ID });
    expect(plan.anyEmail).toBe(false);
    expect(plan.reason).toBe('system_role');
  });

  it("canned cancel/reschedule row (sender_role 'admin', sender is the requesting landscaper) sends nothing", () => {
    const plan = planJobMessageNotifications({
      ...base,
      senderRole: 'admin',
      senderIsGenuineAdmin: false,
      senderId: LAND_ID,
    });
    expect(plan.anyEmail).toBe(false);
    expect(plan.participantRecipients).toEqual([]);
    expect(plan.alertAdmin).toBe(false);
    expect(plan.reason).toBe('nonhuman_admin_row');
  });

  it('test jobs suppress all email even for human messages', () => {
    const plan = planJobMessageNotifications({ ...base, isTestJob: true });
    expect(plan.anyEmail).toBe(false);
    expect(plan.reason).toBe('test_job');
  });

  it('genuine admin post with no participants sends nothing', () => {
    const plan = planJobMessageNotifications({
      ...base,
      senderRole: 'admin',
      senderIsGenuineAdmin: true,
      senderId: ADMIN_ID,
      client: null,
      landscaper: null,
    });
    expect(plan.anyEmail).toBe(false);
    expect(plan.reason).toBe('no_participant');
  });
});

describe('isTestJobRecord — codebase convention', () => {
  it('flags is_test_data and TEST-prefixed customer names only', () => {
    expect(isTestJobRecord({ is_test_data: true })).toBe(true);
    expect(isTestJobRecord({ customer_name: 'TEST Dec26' })).toBe(true);
    expect(isTestJobRecord({ customer_name: 'Whitney Bennett' })).toBe(false);
    expect(isTestJobRecord({ is_test_data: false, customer_name: null })).toBe(false);
    expect(isTestJobRecord(null)).toBe(false);
  });
});

describe('job message email templates', () => {
  it('participant email carries the job reference, sender, preview, and dashboard link', () => {
    const html = jobMessageNotificationTemplate({
      name: 'Jamie Operator',
      senderName: 'Whitney Bennett',
      jobRef: 'GLX-J2243',
      serviceLabel: 'Lawn Care',
      excerpt: 'Is there a way to cancel my service request?',
      dashboardUrl: 'https://greenscapelux.com/landscaper-dashboard',
    });
    expect(html).toContain('GLX-J2243');
    expect(html).toContain('Whitney Bennett');
    expect(html).toContain('Is there a way to cancel my service request?');
    expect(html).toContain('https://greenscapelux.com/landscaper-dashboard');
  });

  it('escapes user-generated content in the preview', () => {
    const html = jobMessageNotificationTemplate({
      name: 'Jamie',
      senderName: 'A <b>Client</b>',
      jobRef: 'GLX-J1',
      excerpt: '<script>alert(1)</script>',
      dashboardUrl: 'https://greenscapelux.com/client-dashboard',
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<b>Client</b>');
  });

  it('admin alert links to the admin message viewer and names the job', () => {
    const html = jobMessageAdminAlertTemplate({
      jobRef: 'GLX-J2243',
      senderName: 'Whitney Bennett',
      senderRole: 'client',
      excerpt: 'What is the status?',
      adminUrl: 'https://greenscapelux.com/admin/messages',
    });
    expect(html).toContain('GLX-J2243');
    expect(html).toContain('https://greenscapelux.com/admin/messages');
    expect(html).toContain('client');
  });
});

describe('job message alert wiring', () => {
  it('migration installs the trigger, the human gate, and the pg_net call to the function', () => {
    const sql = readFileSync('supabase/migrations/20261226_job_message_email_alerts.sql', 'utf8');
    expect(sql).toContain('trg_gsl_job_message_alerts');
    expect(sql).toContain('functions/v1/job-message-notify');
    expect(sql).toContain("NEW.sender_role NOT IN ('client', 'landscaper', 'admin')");
    expect(sql).toContain('service_role_key');
    expect(sql).toContain('jobmsg-admin:');
  });

  it('edge function plans via the shared planner and confines test sends to the admin mailbox', () => {
    const src = readFileSync('supabase/functions/job-message-notify/index.ts', 'utf8');
    expect(src).toContain('planJobMessageNotifications');
    expect(src).toContain('jobMessageNotificationTemplate');
    expect(src).toContain('jobMessageAdminAlertTemplate');
    expect(src).toContain('cmatthews@greenscapelux.com');
    expect(src).toContain('support.team@greenscapelux.com');
    // Dec 27, 2026 address rule: participant reply_to follows the
    // recipient — support@ for clients, support.team@ for landscapers.
    expect(src).toContain('REPLY_TO_CLIENT = "support@greenscapelux.com"');
    expect(src).toContain('REPLY_TO_OPERATOR = "support.team@greenscapelux.com"');
    expect(src).toContain('replyTo: role === "landscaper" ? REPLY_TO_OPERATOR : REPLY_TO_CLIENT');
  });
});
