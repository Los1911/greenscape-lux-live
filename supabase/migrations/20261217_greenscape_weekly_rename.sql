-- Greenscape Weekly rename (Carlos, Dec 17, 2026). Was Landscaper Weekly.
-- Table/RPC names stay internal to avoid breaking the live form; only the
-- recorded source label changes for new signups.
ALTER TABLE public.landscaper_weekly_signups
  ALTER COLUMN source SET DEFAULT 'greenscape-weekly';
