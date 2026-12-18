-- Fix check_service_coverage: landscapers.rating does not exist.
-- Canonical rating column used across the app is average_rating.
-- Signature, SECURITY DEFINER, search_path, and existing grants are preserved
-- by CREATE OR REPLACE with the same function identity.
CREATE OR REPLACE FUNCTION public.check_service_coverage(zip text)
RETURNS TABLE(has_coverage boolean, landscaper_count bigint, avg_rating numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    COUNT(*) > 0 AS has_coverage,
    COUNT(*)::BIGINT AS landscaper_count,
    COALESCE(AVG(l.average_rating), 0)::NUMERIC AS avg_rating
  FROM landscapers l
  JOIN landscapers_service_areas lsa ON l.id = lsa.landscaper_id
  WHERE lsa.zip_code = zip
    AND l.approved = true;
END;
$function$;
