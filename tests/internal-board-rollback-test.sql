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
rollback;
