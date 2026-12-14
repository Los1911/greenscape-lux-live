-- Dec 14, 2026 fix: create-quote-and-job-public stores the quote in
-- public.quotes (quote_id 'QR-...', numeric id) and creates public.jobs
-- (UUID id). It does NOT insert into quote_requests. Link photos to jobs.
ALTER TABLE public.quote_request_photos
  ADD COLUMN IF NOT EXISTS job_id UUID REFERENCES public.jobs(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS quote_ref TEXT;
ALTER TABLE public.quote_request_photos
  ALTER COLUMN quote_request_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quote_request_photos_job
  ON public.quote_request_photos(job_id);
