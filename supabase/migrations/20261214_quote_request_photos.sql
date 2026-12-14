-- Quote request property photos (Dec 14, 2026). NOT YET DEPLOYED.
-- Deploy only with Carlos approval. Idempotent where Postgres allows.
-- Design: guests never write storage directly. The upload-quote-photos edge
-- function (service role) validates quote id + email, then writes to the
-- private quote-photos bucket and records rows here.

ALTER TABLE public.quote_requests
  ADD COLUMN IF NOT EXISTS photo_paths TEXT[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS public.quote_request_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_request_id UUID NOT NULL REFERENCES public.quote_requests(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL UNIQUE,
  file_name TEXT,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp','image/heic','image/heif')),
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_quote_request_photos_quote
  ON public.quote_request_photos(quote_request_id);

ALTER TABLE public.quote_request_photos ENABLE ROW LEVEL SECURITY;
-- No anon policies: anon cannot read/insert/update/delete rows directly.
-- Admins read; service role (edge function) bypasses RLS for writes.
DROP POLICY IF EXISTS "Admins can view quote request photos" ON public.quote_request_photos;
CREATE POLICY "Admins can view quote request photos"
  ON public.quote_request_photos FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'));

-- Private bucket, 10MB/file, images only.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('quote-photos','quote-photos', false, 10485760,
        ARRAY['image/jpeg','image/png','image/webp','image/heic','image/heif'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage policies: no anon access at all (edge function service role writes).
-- Authenticated admins may read objects for review (signed URLs preferred in UI).
DROP POLICY IF EXISTS "Admins can read quote photos" ON storage.objects;
CREATE POLICY "Admins can read quote photos"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'quote-photos'
         AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'));
