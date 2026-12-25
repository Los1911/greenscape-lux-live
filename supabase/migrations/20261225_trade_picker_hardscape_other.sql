-- Trade picker expansion Dec 25, 2026. Rerunnable.
-- Production reality found while applying: the Dec 15 catalog constraint
-- (landscapers_specialties_valid) was never applied in production. The live
-- constraint is the older landscapers_specialties_check with a legacy value
-- list (landscaping, hardscaping, irrigation, lighting, tree_care, lawn_care,
-- garden_design, pool, fencing, concrete, electrical, plumbing, carpentry,
-- painting, roofing, hvac, cleaning, snow_removal, pest_control,
-- general_contractor), and live rows use garden_design, hardscaping,
-- irrigation, landscaping, lawn_care, tree_care.
-- This migration replaces that constraint with the UNION of the legacy list
-- and the full vendor trade catalog plus the two new ids Carlos approved
-- (hardscape, other), so every existing row stays valid and the Professional
-- Setup wizard can save catalog trade ids.
alter table public.landscapers drop constraint if exists landscapers_specialties_check;
alter table public.landscapers drop constraint if exists landscapers_specialties_valid;
alter table public.landscapers add constraint landscapers_specialties_valid check (specialties <@ array['landscaping','mulch_pine_straw','hedge_shrub','leaf_cleanup','sod','aeration_overseed','irrigation','tree_partner','pressure_washing','trash_out_junk','gutters','holiday_lighting','commercial_hoa','property_flip','hardscape','other','hardscaping','lighting','tree_care','lawn_care','garden_design','pool','fencing','concrete','electrical','plumbing','carpentry','painting','roofing','hvac','cleaning','snow_removal','pest_control','general_contractor']::text[]);
