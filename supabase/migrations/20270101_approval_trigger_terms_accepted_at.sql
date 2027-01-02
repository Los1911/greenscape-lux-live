-- Approval trigger alignment (build step 1 follow-up, approved by Carlos Jan 1, 2027).
-- Aligns gsl_block_vendor_approval_without_terms with the dispatch gate fix in
-- 20270101_dispatch_gate_terms_accepted_at.sql and with the onboarding checklist:
-- one fact, same evidence. A vendor agreement counts as accepted when EITHER the
-- landscaper row carries terms_accepted_at OR a vendor_terms_acceptances row exists
-- for the current agreement version. Before this migration the approval trigger
-- counted acceptance rows only, so an operator whose agreement was recorded as
-- terms_accepted_at passed the checklist and the dispatch gate but could not be
-- approved. Rerunnable. No sends. No money movement.
ALTER TABLE public.landscapers ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;
CREATE OR REPLACE FUNCTION public.gsl_block_vendor_approval_without_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.approved IS TRUE AND coalesce(OLD.approved,false) IS FALSE THEN
  IF NEW.terms_accepted_at IS NULL AND NOT EXISTS(SELECT 1 FROM public.vendor_terms_acceptances a WHERE a.user_id=NEW.user_id AND a.agreement_version='2026-12-15-v1') THEN
   RAISE EXCEPTION 'Vendor agreement acceptance required before approval';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_block_vendor_approval_without_terms ON public.landscapers;
CREATE TRIGGER trg_block_vendor_approval_without_terms BEFORE UPDATE OF approved ON public.landscapers
FOR EACH ROW EXECUTE FUNCTION public.gsl_block_vendor_approval_without_terms();
