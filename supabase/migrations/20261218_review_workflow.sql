-- GreenScape Lux review workflow, Dec 18, 2026
-- One door: authenticated client, own completed + paid non-test job, one review per job.
-- Reviews start unapproved. Admin approves before landing display or rating stats.
alter table public.reviews add column if not exists service_name text;
alter table public.reviews alter column is_approved set default false;
-- Legacy customer row may not exist for an auth client; job ownership is the verification gate.
alter table public.reviews alter column customer_id drop not null;
create unique index if not exists reviews_one_per_job_idx on public.reviews(job_id) where job_id is not null;

create or replace function public.gsl_submit_job_review(p_job_id uuid, p_rating integer, p_comment text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_job public.jobs%rowtype; v_landscaper uuid; v_customer uuid; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_rating < 1 or p_rating > 5 then raise exception 'Rating must be 1 to 5'; end if;
  if length(coalesce(p_comment,'')) > 1000 then raise exception 'Review is too long'; end if;
  select * into v_job from public.jobs where id=p_job_id;
  if not found then raise exception 'Job not found'; end if;
  if coalesce(v_job.is_test_data,false) then raise exception 'Test jobs cannot be reviewed'; end if;
  if v_job.status::text <> 'completed' then raise exception 'Job is not completed'; end if;
  if not (v_job.payment_status::text='paid' or coalesce(v_job.client_paid,false)) then raise exception 'Job is not paid'; end if;
  if not (v_job.client_user_id=auth.uid() or v_job.user_id=auth.uid() or v_job.client_id=auth.uid()) then raise exception 'This is not your job'; end if;
  if exists(select 1 from public.reviews where job_id=p_job_id) then
    return jsonb_build_object('status','already_reviewed');
  end if;
  select id into v_landscaper from public.landscapers where id=v_job.landscaper_id;
  if v_landscaper is null then select id into v_landscaper from public.landscapers where user_id=v_job.assigned_to limit 1; end if;
  select id into v_customer from public.customers where auth_user_id=auth.uid() or user_id=auth.uid() or id=v_job.client_id limit 1;
  insert into public.reviews(customer_id,job_id,landscaper_id,rating,comment,service_name,is_verified,is_approved)
  values(v_customer,p_job_id,v_landscaper,p_rating,nullif(trim(coalesce(p_comment,'')),''),coalesce(v_job.service_name,v_job.service_type),true,false)
  returning id into v_id;
  update public.jobs set review_submitted=true where id=p_job_id;
  return jsonb_build_object('status','submitted','review_id',v_id,'approved',false);
exception when unique_violation then
  return jsonb_build_object('status','already_reviewed');
end $$;

create or replace function public.gsl_public_reviews(p_limit integer default 6)
returns table(rating integer, comment text, service_name text, created_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select r.rating, r.comment, r.service_name, r.created_at
  from public.reviews r
  where r.is_approved=true and r.is_verified=true
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit,6),1),12)
$$;

create or replace function public.gsl_admin_reviews()
returns table(id uuid, job_id uuid, rating integer, comment text, service_name text, is_approved boolean, is_verified boolean, created_at timestamptz)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.gsl_is_admin() then raise exception 'Admin only'; end if;
  return query select r.id,r.job_id,r.rating,r.comment,r.service_name,r.is_approved,r.is_verified,r.created_at
    from public.reviews r order by r.is_approved asc, r.created_at desc limit 50;
end $$;

create or replace function public.gsl_admin_moderate_review(p_review_id uuid, p_approved boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.gsl_is_admin() then raise exception 'Admin only'; end if;
  update public.reviews set is_approved=p_approved, updated_at=now() where id=p_review_id;
  if not found then raise exception 'Review not found'; end if;
  return jsonb_build_object('status','moderated','approved',p_approved);
end $$;

revoke all on function public.gsl_submit_job_review(uuid,integer,text) from public, anon;
grant execute on function public.gsl_submit_job_review(uuid,integer,text) to authenticated;
revoke all on function public.gsl_public_reviews(integer) from public;
grant execute on function public.gsl_public_reviews(integer) to anon, authenticated;
revoke all on function public.gsl_admin_reviews() from public, anon;
grant execute on function public.gsl_admin_reviews() to authenticated;
revoke all on function public.gsl_admin_moderate_review(uuid,boolean) from public, anon;
grant execute on function public.gsl_admin_moderate_review(uuid,boolean) to authenticated;
