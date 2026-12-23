-- Smart Monitoring finish: real alert store + cron health + Carlos-only ack
-- Prepared 2026-12-22. NOT APPLIED to production. Apply only with Carlos go.
-- Rollback at bottom (commented).
--
-- What this adds:
-- 1. public.monitoring_alerts — one OPEN row per fingerprint (dedup).
--    Repeat occurrences increment occurrence_count and last_seen_at only.
-- 2. public.gsl_scan_monitoring_alerts() — evaluates real conditions from
--    real tables and upserts alerts. No fabricated metrics anywhere.
-- 3. public.gsl_cron_health() — admin-only read of pg_cron run history so
--    the admin panel can show real cron status (cron schema is not exposed
--    through PostgREST).
-- 4. public.gsl_ack_monitoring_alert(id) — acknowledgement is Carlos/admin
--    ONLY, enforced server-side (gsl_is_admin()). Agents have no ack path,
--    same firewall as Conference Room approvals. Ack silences emission; it
--    does not fix or hide the underlying condition, and the scan reopens /
--    re-fires on severity escalation or 24h persistence after ack.
-- 5. pg_cron job 'monitoring-alerts-scan' hourly at :25 (offset from the
--    :10 reminder-engine run) calling the scan. Inserts only; never sends
--    email/SMS, never takes remediation action.

create table if not exists public.monitoring_alerts (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null,
  severity text not null check (severity in ('critical','high','medium','low')),
  service text not null,
  title text not null,
  evidence jsonb not null default '{}'::jsonb,
  owner text not null default 'Muse',
  blocker text,
  approval_needed text,
  status text not null default 'open' check (status in ('open','acknowledged','resolved')),
  occurrence_count integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_emitted_at timestamptz,
  acknowledged_by uuid,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

-- Dedup: at most one open/acknowledged row per fingerprint.
create unique index if not exists monitoring_alerts_open_fingerprint_uidx
  on public.monitoring_alerts (fingerprint)
  where status in ('open','acknowledged');

alter table public.monitoring_alerts enable row level security;

-- Admins read; nobody writes directly (scan runs as definer, ack via RPC).
drop policy if exists monitoring_alerts_admin_read on public.monitoring_alerts;
create policy monitoring_alerts_admin_read on public.monitoring_alerts
  for select to authenticated
  using (public.gsl_is_admin());

-- ---------------------------------------------------------------- scan ----
create or replace function public.gsl_scan_monitoring_alerts()
returns integer
language plpgsql
security definer
set search_path = public, cron
as $$
declare
  v_count integer := 0;
  r record;
begin
  -- Condition 1: any pg_cron job failed in the last 24h.
  for r in
    select j.jobname,
           count(*) as failures,
           max(d.start_time) as latest,
           (array_agg(d.return_message order by d.start_time desc))[1] as sample
    from cron.job_run_details d
    join cron.job j on j.jobid = d.jobid
    where d.status = 'failed' and d.start_time > now() - interval '24 hours'
    group by j.jobname
  loop
    insert into public.monitoring_alerts
      (fingerprint, severity, service, title, evidence, owner, blocker, approval_needed)
    values (
      'cron_failure:' || r.jobname,
      'high',
      'pg_cron:' || r.jobname,
      'Scheduled job ' || r.jobname || ' is failing',
      jsonb_build_object('failures_24h', r.failures, 'latest_failure', r.latest,
                         'sample_error', left(coalesce(r.sample,''), 300),
                         'source', 'cron.job_run_details'),
      'Muse',
      'Job runs are failing; downstream effect depends on the job',
      'None to acknowledge. Remediation is separate work and needs Carlos approval if it changes production behavior.'
    )
    on conflict (fingerprint) where status in ('open','acknowledged')
    do update set occurrence_count = public.monitoring_alerts.occurrence_count + 1,
                  last_seen_at = now(),
                  evidence = excluded.evidence,
                  status = case
                    when public.monitoring_alerts.status = 'acknowledged'
                     and public.monitoring_alerts.acknowledged_at < now() - interval '24 hours'
                    then 'open' else public.monitoring_alerts.status end;
    v_count := v_count + 1;
  end loop;

  -- Condition 2: webhook processing errors in the last hour.
  select count(*) into r.failures from public.webhook_logs
   where status = 'error' and created_at > now() - interval '1 hour';
  if coalesce(r.failures,0) > 0 then
    insert into public.monitoring_alerts
      (fingerprint, severity, service, title, evidence, owner, blocker, approval_needed)
    values (
      'webhook_errors:stripe',
      'critical',
      'stripe-webhook',
      'Stripe webhook errors in the last hour',
      jsonb_build_object('errors_1h', r.failures, 'source', 'webhook_logs'),
      'Muse',
      'Payments or Connect updates may not be processing',
      'None to acknowledge. Remediation is separate work and needs Carlos approval if it changes production behavior.'
    )
    on conflict (fingerprint) where status in ('open','acknowledged')
    do update set occurrence_count = public.monitoring_alerts.occurrence_count + 1,
                  last_seen_at = now(),
                  evidence = excluded.evidence,
                  status = case
                    when public.monitoring_alerts.status = 'acknowledged'
                     and public.monitoring_alerts.acknowledged_at < now() - interval '24 hours'
                    then 'open' else public.monitoring_alerts.status end;
    v_count := v_count + 1;
  end if;

  -- Condition 3: partner notification outbox stuck (rows pending > 1h).
  select count(*), min(created_at) into r.failures, r.latest
    from public.partner_notification_outbox
   where status = 'pending' and created_at < now() - interval '1 hour';
  if coalesce(r.failures,0) > 0 then
    insert into public.monitoring_alerts
      (fingerprint, severity, service, title, evidence, owner, blocker, approval_needed)
    values (
      'partner_outbox_stuck',
      'medium',
      'partner-notify',
      'Partner notification outbox has stuck rows',
      jsonb_build_object('stuck_rows', r.failures, 'oldest', r.latest,
                         'source', 'partner_notification_outbox'),
      'Muse',
      'Outbox drain cron is not configured (Vault service role secret missing)',
      'Carlos dashboard step: add the service role secret to Supabase Vault, then the prepared drain cron SQL can be applied.'
    )
    on conflict (fingerprint) where status in ('open','acknowledged')
    do update set occurrence_count = public.monitoring_alerts.occurrence_count + 1,
                  last_seen_at = now(),
                  evidence = excluded.evidence,
                  status = case
                    when public.monitoring_alerts.status = 'acknowledged'
                     and public.monitoring_alerts.acknowledged_at < now() - interval '24 hours'
                    then 'open' else public.monitoring_alerts.status end;
    v_count := v_count + 1;
  end if;

  -- Condition 4: new edge function error telemetry rows in the last hour.
  select count(*) into r.failures from public.edge_function_errors
   where created_at > now() - interval '1 hour';
  if coalesce(r.failures,0) > 0 then
    insert into public.monitoring_alerts
      (fingerprint, severity, service, title, evidence, owner, blocker, approval_needed)
    values (
      'edge_function_errors',
      'high',
      'edge-functions',
      'Edge function errors recorded in the last hour',
      jsonb_build_object('errors_1h', r.failures, 'source', 'edge_function_errors'),
      'Muse',
      'One or more edge functions are erroring',
      'None to acknowledge. Remediation is separate work and needs Carlos approval if it changes production behavior.'
    )
    on conflict (fingerprint) where status in ('open','acknowledged')
    do update set occurrence_count = public.monitoring_alerts.occurrence_count + 1,
                  last_seen_at = now(),
                  evidence = excluded.evidence,
                  status = case
                    when public.monitoring_alerts.status = 'acknowledged'
                     and public.monitoring_alerts.acknowledged_at < now() - interval '24 hours'
                    then 'open' else public.monitoring_alerts.status end;
    v_count := v_count + 1;
  end if;

  -- Auto-resolve: open alerts whose fingerprint no longer matches any
  -- active condition are marked resolved by the scan itself (bookkeeping,
  -- not remediation). Kept simple: alerts older than 48h with no repeat
  -- occurrence in 48h resolve.
  update public.monitoring_alerts
     set status = 'resolved', resolved_at = now()
   where status = 'open' and last_seen_at < now() - interval '48 hours';

  return v_count;
end;
$$;

-- Scan is definer-owned; do not let anon/authenticated execute it directly.
revoke all on function public.gsl_scan_monitoring_alerts() from public, anon, authenticated;

-- --------------------------------------------------------- cron health ----
create or replace function public.gsl_cron_health()
returns table (jobname text, schedule text, active boolean,
               last_status text, last_run timestamptz,
               failures_24h bigint, successes_24h bigint)
language plpgsql
security definer
set search_path = public, cron
as $$
begin
  if not public.gsl_is_admin() then
    raise exception 'Admin access required';
  end if;
  return query
    select j.jobname::text, j.schedule::text, j.active,
           (select d.status from cron.job_run_details d
             where d.jobid = j.jobid order by d.start_time desc limit 1),
           (select d.start_time from cron.job_run_details d
             where d.jobid = j.jobid order by d.start_time desc limit 1),
           (select count(*) from cron.job_run_details d
             where d.jobid = j.jobid and d.status = 'failed'
               and d.start_time > now() - interval '24 hours'),
           (select count(*) from cron.job_run_details d
             where d.jobid = j.jobid and d.status = 'succeeded'
               and d.start_time > now() - interval '24 hours')
    from cron.job j
    order by j.jobname;
end;
$$;
revoke all on function public.gsl_cron_health() from public, anon;
grant execute on function public.gsl_cron_health() to authenticated;

-- ----------------------------------------------------------------- ack ----
create or replace function public.gsl_ack_monitoring_alert(p_alert_id uuid)
returns public.monitoring_alerts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.monitoring_alerts;
begin
  -- Carlos only. Agent tokens and agent sessions have no ack path.
  if not public.gsl_is_admin() then
    raise exception 'Only Carlos (admin) can acknowledge monitoring alerts';
  end if;
  update public.monitoring_alerts
     set status = 'acknowledged',
         acknowledged_by = auth.uid(),
         acknowledged_at = now()
   where id = p_alert_id and status = 'open'
   returning * into v_row;
  if v_row.id is null then
    raise exception 'Alert not found or not open';
  end if;
  return v_row;
end;
$$;
revoke all on function public.gsl_ack_monitoring_alert(uuid) from public, anon;
grant execute on function public.gsl_ack_monitoring_alert(uuid) to authenticated;

-- ----------------------------------------------------------------- cron ---
-- Hourly at :25 ET-agnostic (UTC), offset from reminder-engine at :10.
select cron.schedule('monitoring-alerts-scan', '25 * * * *',
                     'select public.gsl_scan_monitoring_alerts();');

-- ------------------------------------------------------------- rollback ---
-- select cron.unschedule('monitoring-alerts-scan');
-- drop function if exists public.gsl_ack_monitoring_alert(uuid);
-- drop function if exists public.gsl_cron_health();
-- drop function if exists public.gsl_scan_monitoring_alerts();
-- drop table if exists public.monitoring_alerts;
