-- ── Comms Safety Net v1: the board (Dec 27, 2026) ──────────────────
--
-- Approved by Carlos Dec 27, 2026 after the compiled recommendation
-- (COMMS_SAFETY_NET_RECOMMENDATION_2026-12-27.md) and the three $0
-- gate checks. v1 is a read-only intake / ownership / overdue-alert
-- board. It sends nothing and replies to nothing; replies keep going
-- out through the original channel, and the board links back to it.
--
-- What this installs:
--   1. public.comms_board_items — one row per inbound item. Automated
--      intake exists ONLY for the two native channels (in-app job
--      messages, website quote requests). One row per (channel,
--      source_ref) so a duplicate delivery can never hide a missing
--      message, and a re-delivery updates the same row.
--   2. public.comms_manual_lanes — one row per channel that has no
--      automated route yet (Zoho email, Quo, FB Messenger, Instagram
--      DMs, Nextdoor), with a named owner and a last-checked stamp so
--      a stale manual channel is visible instead of silent.
--   3. Triggers on job_messages and quotes that create/update board
--      items, following the PR #92 human/test gates. Everything is
--      exception-guarded: a board failure can NEVER block a message
--      or quote insert.
--   4. public.gsl_comms_business_deadline() — the 4-business-hour
--      deadline (Astra's aging rule, accepted): business hours are
--      Mon–Sat 08:00–20:00 America/New_York (GSL hours).
--   5. public.gsl_scan_comms_overdue_alerts() + pg_cron hourly —
--      overdue open automated items surface through the existing
--      Smart Monitoring alert store (monitoring_alerts), and resolve
--      themselves once the item is answered/closed or no longer
--      overdue. Inserts only; never sends email/SMS.
--
-- Identity rule (Astra, accepted): suggested_match_id is a SUGGESTION
-- only. Nothing in this migration merges customer records, and no
-- trigger writes another customer's data into an item.
--
-- NOT in v1 (deliberate): sending/replying from the board, Zoho API
-- polling (gate failed; pending Carlos's OAuth consent), Quo intake
-- (blocked; pending his sign-in), Meta inbox reads (link-out only),
-- the daily ID-reconciliation job (follow-up once intake exists),
-- and retiring any existing check or sweep.

-- ── 1. Board items ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.comms_board_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_channel text NOT NULL CHECK (source_channel IN
    ('job_message','quote_request','zoho_email','quo','facebook_messenger','instagram_dm','nextdoor')),
  source_ref text NOT NULL,
  job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
  customer_label text,
  contact text,
  subject text,
  summary text,
  received_at timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  owner text NOT NULL DEFAULT 'Carlos',
  lane_type text NOT NULL DEFAULT 'automated' CHECK (lane_type IN ('automated','manual')),
  last_checked_at timestamptz,
  link_url text,
  suggested_match_id uuid REFERENCES public.comms_board_items(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_channel, source_ref)
);

CREATE INDEX IF NOT EXISTS comms_board_items_status_received_idx
  ON public.comms_board_items (status, received_at);
CREATE INDEX IF NOT EXISTS comms_board_items_contact_idx
  ON public.comms_board_items (lower(contact));

ALTER TABLE public.comms_board_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS comms_board_items_admin_all ON public.comms_board_items;
CREATE POLICY comms_board_items_admin_all ON public.comms_board_items
  FOR ALL TO authenticated
  USING (public.gsl_is_admin()) WITH CHECK (public.gsl_is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.comms_board_items TO authenticated, service_role;

-- ── 2. Manual lanes ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.comms_manual_lanes (
  channel text PRIMARY KEY CHECK (channel IN
    ('zoho_email','quo','facebook_messenger','instagram_dm','nextdoor')),
  label text NOT NULL,
  owner text NOT NULL,
  link_url text,
  note text,
  last_checked_at timestamptz,
  last_checked_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.comms_manual_lanes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS comms_manual_lanes_admin_all ON public.comms_manual_lanes;
CREATE POLICY comms_manual_lanes_admin_all ON public.comms_manual_lanes
  FOR ALL TO authenticated
  USING (public.gsl_is_admin()) WITH CHECK (public.gsl_is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.comms_manual_lanes TO authenticated, service_role;

INSERT INTO public.comms_manual_lanes (channel, label, owner, link_url, note) VALUES
  ('zoho_email', 'Zoho Email', 'Muse', 'https://mail.zoho.com',
   'All five GSL addresses. Covered by the daily unanswered-mail sweep and morning batch until the Zoho OAuth connection lands (one Carlos consent click).'),
  ('quo', 'Quo Phone Line', 'Carlos', 'https://www.quo.com',
   'Calls, texts, voicemail on (980) 746-3836. Automated intake waits on the Quo sign-in check (plan/API entitlement, notification setting).'),
  ('facebook_messenger', 'Facebook Messenger', 'Carlos', 'https://business.facebook.com',
   'GSL Page inbox. No programmatic read route exists today; reply in Business Suite. Daily platform watch continues.'),
  ('instagram_dm', 'Instagram DMs', 'Carlos', 'https://www.instagram.com',
   '@greenscape_lux direct messages. Report-only watch; DM connector not connected.'),
  ('nextdoor', 'Nextdoor', 'Carlos', 'https://www.nextdoor.com',
   'Business messages. No free intake route; service-request alerts stay parked (paid).')
ON CONFLICT (channel) DO NOTHING;

-- ── 3. The 4-business-hour deadline ──────────────────────────────────
-- Business hours: Mon–Sat 08:00–20:00 America/New_York. The deadline is
-- the instant when 4 hours (240 minutes) of business-window time have
-- elapsed since receipt; the clock pauses outside the window and all
-- day Sunday. Mirrored in src/lib/commsBoard.ts (unit-tested there).
CREATE OR REPLACE FUNCTION public.gsl_comms_business_deadline(p_received timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_remaining integer := 240;
  v_cursor timestamptz := p_received;
  v_start_local timestamp;
  v_guard integer := 0;
BEGIN
  WHILE v_remaining > 0 AND v_guard < 20160 LOOP
    v_start_local := v_cursor AT TIME ZONE 'America/New_York';
    v_cursor := v_cursor + interval '1 minute';
    v_guard := v_guard + 1;
    IF extract(dow FROM v_start_local) BETWEEN 1 AND 6
       AND v_start_local::time >= time '08:00'
       AND v_start_local::time < time '20:00' THEN
      v_remaining := v_remaining - 1;
    END IF;
  END LOOP;
  RETURN v_cursor;
END $$;

REVOKE ALL ON FUNCTION public.gsl_comms_business_deadline(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_comms_business_deadline(timestamptz) TO authenticated, service_role;

-- ── 4a. Intake: in-app job messages ──────────────────────────────────
-- One board item per job conversation. A client message opens (or
-- reopens) the item and starts the aging clock; a landscaper/admin
-- message marks it answered. Human gate + test gate mirror PR #92.
CREATE OR REPLACE FUNCTION public.gsl_comms_board_on_job_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_job public.jobs%ROWTYPE;
  v_existing_id uuid;
  v_existing_status text;
  v_match uuid;
BEGIN
  BEGIN
    -- Non-human roles never reach the board.
    IF NEW.sender_role NOT IN ('client', 'landscaper', 'admin') THEN
      RETURN NEW;
    END IF;

    -- Canned cancel/reschedule rows wear sender_role='admin' with the
    -- requesting user as sender; only a genuine admin post counts.
    IF NEW.sender_role = 'admin' AND NOT EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.id = NEW.sender_id AND p.role = 'admin'
    ) AND NOT EXISTS (
      SELECT 1 FROM auth.users u WHERE u.id = NEW.sender_id
        AND lower(u.email) IN ('cmatthews@greenscapelux.com', 'admin.1@greenscapelux.com')
    ) THEN
      RETURN NEW;
    END IF;

    SELECT * INTO v_job FROM public.jobs WHERE id = NEW.job_id;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;

    -- Test gate: same convention as the PR #92 planner
    -- (is_test_data === true or customer_name starting with TEST).
    IF coalesce(v_job.is_test_data, false)
       OR coalesce(v_job.customer_name, '') ~* '^TEST([^A-Za-z0-9]|$)' THEN
      RETURN NEW;
    END IF;

    SELECT id, status INTO v_existing_id, v_existing_status
      FROM public.comms_board_items
     WHERE source_channel = 'job_message' AND source_ref = NEW.job_id::text;

    IF v_existing_id IS NULL THEN
      -- Suggestion only: a quote from the same email may be the same
      -- customer. Never merged; a human decides.
      IF v_job.client_email IS NOT NULL THEN
        SELECT id INTO v_match FROM public.comms_board_items
         WHERE source_channel = 'quote_request'
           AND lower(contact) = lower(v_job.client_email)
         ORDER BY received_at DESC LIMIT 1;
      END IF;
      INSERT INTO public.comms_board_items
        (source_channel, source_ref, job_id, customer_label, contact,
         subject, summary, received_at, last_activity_at, status,
         owner, lane_type, link_url, suggested_match_id)
      VALUES
        ('job_message', NEW.job_id::text, NEW.job_id, v_job.customer_name,
         v_job.client_email,
         'Job ' || coalesce(v_job.display_id, '') || ' conversation',
         left(NEW.message, 280),
         NEW.created_at, NEW.created_at,
         CASE WHEN NEW.sender_role = 'client' THEN 'open' ELSE 'answered' END,
         'Carlos', 'automated', '/admin/messages', v_match);
    ELSE
      UPDATE public.comms_board_items SET
        last_activity_at = NEW.created_at,
        summary = left(NEW.message, 280),
        status = CASE
          WHEN NEW.sender_role = 'client' AND status <> 'open' THEN 'open'
          WHEN NEW.sender_role IN ('landscaper', 'admin') AND status = 'open' THEN 'answered'
          ELSE status END,
        -- A reopened item ages from the new unanswered message, not
        -- from the original (already answered) one.
        received_at = CASE
          WHEN NEW.sender_role = 'client' AND status <> 'open' THEN NEW.created_at
          ELSE received_at END,
        updated_at = now()
      WHERE id = v_existing_id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gsl_comms_board_on_job_message failed for message %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_gsl_comms_board_job_message ON public.job_messages;
CREATE TRIGGER trg_gsl_comms_board_job_message
  AFTER INSERT ON public.job_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.gsl_comms_board_on_job_message();

-- ── 4b. Intake: website quote requests ───────────────────────────────
-- quotes.created_at is timestamp WITHOUT time zone, written by the
-- public quote function in UTC; it is read back as UTC here.
CREATE OR REPLACE FUNCTION public.gsl_comms_board_on_quote()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_match uuid;
  v_received timestamptz;
BEGIN
  BEGIN
    -- Test gate: quotes has no is_test_data flag, so test rows are
    -- recognised by the markers the codebase and probes actually use
    -- (TEST / [TEST] / ZZTEST names, example.com addresses).
    IF coalesce(NEW.customer_name, '') ~* '^(\[TEST\]|TEST([^A-Za-z0-9]|$)|ZZTEST)'
       OR coalesce(NEW.customer_name, '') ILIKE '%[TEST]%'
       OR coalesce(NEW.customer_email, '') ILIKE '%@example.com' THEN
      RETURN NEW;
    END IF;

    v_received := NEW.created_at AT TIME ZONE 'UTC';

    IF NEW.customer_email IS NOT NULL THEN
      SELECT id INTO v_match FROM public.comms_board_items
       WHERE source_channel = 'job_message'
         AND lower(contact) = lower(NEW.customer_email)
       ORDER BY received_at DESC LIMIT 1;
    END IF;

    INSERT INTO public.comms_board_items
      (source_channel, source_ref, customer_label, contact, subject,
       summary, received_at, last_activity_at, status, owner, lane_type,
       link_url, suggested_match_id)
    VALUES
      ('quote_request',
       coalesce(NEW.quote_id, 'quote-' || NEW.id::text),
       NEW.customer_name, NEW.customer_email,
       'Quote request — ' || coalesce(NEW.service_type, 'Service'),
       left(coalesce(nullif(NEW.notes, ''), array_to_string(NEW.services, ', '), ''), 280),
       v_received, v_received, 'open', 'Carlos', 'automated',
       '/admin-dashboard', v_match)
    ON CONFLICT (source_channel, source_ref) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gsl_comms_board_on_quote failed for quote %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_gsl_comms_board_quote ON public.quotes;
CREATE TRIGGER trg_gsl_comms_board_quote
  AFTER INSERT ON public.quotes
  FOR EACH ROW
  EXECUTE FUNCTION public.gsl_comms_board_on_quote();

-- ── 5. Overdue scan → Smart Monitoring ───────────────────────────────
-- Same upsert shape as gsl_scan_monitoring_alerts() (Dec 22, 2026):
-- one open/acknowledged row per fingerprint, re-fire after a 24h-old
-- acknowledgement. Comms fingerprints resolve themselves when the
-- item stops being open-and-overdue.
CREATE OR REPLACE FUNCTION public.gsl_scan_comms_overdue_alerts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_count integer := 0;
  r record;
BEGIN
  FOR r IN
    SELECT * FROM public.comms_board_items
     WHERE lane_type = 'automated' AND status = 'open'
       AND public.gsl_comms_business_deadline(received_at) < now()
  LOOP
    INSERT INTO public.monitoring_alerts
      (fingerprint, severity, service, title, evidence, owner, blocker, approval_needed)
    VALUES (
      'comms_overdue:' || r.id::text,
      'high',
      'comms-board',
      'Unanswered ' || r.source_channel || ' from ' || coalesce(r.customer_label, 'unknown sender')
        || ' is overdue (past the 4-business-hour rule)',
      jsonb_build_object('board_item_id', r.id, 'channel', r.source_channel,
                         'received_at', r.received_at,
                         'deadline', public.gsl_comms_business_deadline(r.received_at),
                         'source', 'comms_board_items'),
      'Carlos',
      'A client inquiry has waited past the agreed response window',
      'None to acknowledge. Answer the client in the original channel; the board only tracks it.'
    )
    ON CONFLICT (fingerprint) WHERE status IN ('open','acknowledged')
    DO UPDATE SET occurrence_count = public.monitoring_alerts.occurrence_count + 1,
                  last_seen_at = now(),
                  evidence = EXCLUDED.evidence,
                  status = CASE
                    WHEN public.monitoring_alerts.status = 'acknowledged'
                     AND public.monitoring_alerts.acknowledged_at < now() - interval '24 hours'
                    THEN 'open' ELSE public.monitoring_alerts.status END;
    v_count := v_count + 1;
  END LOOP;

  UPDATE public.monitoring_alerts a
     SET status = 'resolved', resolved_at = now()
   WHERE a.fingerprint LIKE 'comms_overdue:%'
     AND a.status = 'open'
     AND NOT EXISTS (
       SELECT 1 FROM public.comms_board_items i
        WHERE a.fingerprint = 'comms_overdue:' || i.id::text
          AND i.lane_type = 'automated' AND i.status = 'open'
          AND public.gsl_comms_business_deadline(i.received_at) < now()
     );

  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.gsl_scan_comms_overdue_alerts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gsl_scan_comms_overdue_alerts() TO authenticated, service_role;

-- Hourly at :45 UTC — offset from monitoring-alerts-scan (:25) and
-- the onboarding drip (:40), same pattern as Dec 22, 2026.
DO $$
BEGIN
  PERFORM cron.unschedule('comms-overdue-scan');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule('comms-overdue-scan', '45 * * * *',
                     'select public.gsl_scan_comms_overdue_alerts();');

-- ── Rollback ─────────────────────────────────────────────────────────
-- SELECT cron.unschedule('comms-overdue-scan');
-- DROP FUNCTION IF EXISTS public.gsl_scan_comms_overdue_alerts();
-- DROP TRIGGER IF EXISTS trg_gsl_comms_board_quote ON public.quotes;
-- DROP TRIGGER IF EXISTS trg_gsl_comms_board_job_message ON public.job_messages;
-- DROP FUNCTION IF EXISTS public.gsl_comms_board_on_quote();
-- DROP FUNCTION IF EXISTS public.gsl_comms_board_on_job_message();
-- DROP FUNCTION IF EXISTS public.gsl_comms_business_deadline(timestamptz);
-- DROP TABLE IF EXISTS public.comms_manual_lanes;
-- DROP TABLE IF EXISTS public.comms_board_items;
