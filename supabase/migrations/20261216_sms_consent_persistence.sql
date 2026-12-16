-- SMS consent evidence from /get-quote checkbox (PR #40 payload).
-- Consent state, timestamp, and disclosure version per quote submission,
-- mirrored on the created job so SMS senders can gate on it.
alter table public.quotes
  add column if not exists sms_consent boolean not null default false,
  add column if not exists sms_consent_at timestamptz,
  add column if not exists sms_consent_version text;

alter table public.jobs
  add column if not exists sms_consent boolean not null default false,
  add column if not exists sms_consent_at timestamptz,
  add column if not exists sms_consent_version text;

comment on column public.quotes.sms_consent is 'Express SMS/call consent checkbox state at quote submission (PR #40). False means do not text.';
comment on column public.quotes.sms_consent_at is 'Timestamp consent was given; null when sms_consent is false.';
comment on column public.quotes.sms_consent_version is 'SMS disclosure version shown at collection, e.g. 2026-12-16-v1.';
comment on column public.jobs.sms_consent is 'Express SMS/call consent carried from quote submission. False means do not text.';
comment on column public.jobs.sms_consent_at is 'Timestamp consent was given; null when sms_consent is false.';
comment on column public.jobs.sms_consent_version is 'SMS disclosure version shown at collection, e.g. 2026-12-16-v1.';
