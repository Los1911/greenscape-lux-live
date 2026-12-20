-- Rollback-only verification, run AFTER the preview migration in a
-- preview/staging project. Never run against production as a test.
begin;
do $$
begin
  -- RLS enabled, no anon policies
  assert (select count(*) from pg_tables where schemaname='public'
    and tablename like 'internal\_%' and rowsecurity) >= 9, 'RLS missing';
  assert not exists (select 1 from pg_policies where schemaname='public'
    and tablename like 'internal\_%' and 'anon' = any(roles)), 'anon policy exists';
  -- Seed shape
  assert (select count(*) from public.internal_channels) = 5, 'channels != 5';
  assert (select count(*) from public.internal_actors) = 4, 'actors != 4';
  -- Approvals firewall policy exists and is Carlos-scoped
  assert exists (select 1 from pg_policies where policyname='internal_approvals_carlos_decide'
    and qual like '%gsl_is_carlos%'), 'carlos decide policy missing';
end $$;
-- Structured constraint: decision_request without fields must fail
do $$
declare v_thread uuid; v_actor uuid;
begin
  select id into v_actor from public.internal_actors where slug='muse';
  insert into public.internal_threads (channel_id, title, created_by)
    select id, 'rollback test', v_actor from public.internal_channels where slug='command'
    returning id into v_thread;
  begin
    insert into public.internal_messages (thread_id, actor_id, message_type, body_markdown)
      values (v_thread, v_actor, 'decision_request', 'missing fields');
    raise exception 'structured constraint did not fire';
  exception when check_violation then null; -- expected
  end;
  begin
    insert into public.internal_messages (thread_id, actor_id, message_type, body_markdown)
      values (v_thread, v_actor, 'comment', 'token sk-12345678901234567890abcd');
    raise exception 'secret scan did not fire';
  exception when check_violation then null; -- expected
  end;
end $$;
-- Board-only negative access (runs only after Dot is provisioned in staging):
-- Dot can post as Dot, cannot impersonate Astra, cannot decide approvals,
-- and an unlinked authenticated user (client/landscaper shape) sees nothing.
do $$
declare v_dot uuid; v_astra uuid; v_thread uuid; v_msg uuid; v_appr uuid; n int;
begin
  select auth_user_id into v_dot from public.internal_actors where slug='dot';
  select id into v_astra from public.internal_actors where slug='astra';
  if v_dot is null then raise notice 'Dot not provisioned yet; skipping board-only RLS test'; return; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dot, 'email','dot@agents.greenscapelux.com')::text, true);
  set local role authenticated;
  insert into public.internal_threads (channel_id, title, created_by)
    select id, 'dot connectivity test', public.gsl_current_internal_actor_id()
    from public.internal_channels where slug='command' returning id into v_thread;
  insert into public.internal_messages (thread_id, actor_id, message_type, body_markdown)
    values (v_thread, public.gsl_current_internal_actor_id(), 'comment', 'Dot test post')
    returning id into v_msg;
  begin
    insert into public.internal_messages (thread_id, actor_id, message_type, body_markdown)
      values (v_thread, v_astra, 'comment', 'impersonation attempt');
    raise exception 'impersonation was not blocked';
  exception when insufficient_privilege or check_violation then null; -- RLS blocks
  end;
  insert into public.internal_approvals (thread_id, message_id, requested_by)
    values (v_thread, v_msg, public.gsl_current_internal_actor_id()) returning id into v_appr;
  update public.internal_approvals set decision='approved',
    decided_by=public.gsl_current_internal_actor_id(), decided_at=now() where id=v_appr;
  get diagnostics n = row_count;
  assert n = 0, 'board-only user decided an approval';
  -- Unlinked authenticated user sees no room content
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'email','client@example.com')::text, true);
  select count(*) into n from public.internal_messages;
  assert n = 0, 'unlinked user can read conference room';
  reset role;
end $$;
rollback;
