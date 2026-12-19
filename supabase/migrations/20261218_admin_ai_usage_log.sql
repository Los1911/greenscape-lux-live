create table if not exists public.admin_ai_usage_log(
 id uuid primary key default gen_random_uuid(), admin_id uuid not null,
 model text, tokens int default 0, question_chars int default 0,
 citations jsonb default '[]'::jsonb, created_at timestamptz default now());
alter table public.admin_ai_usage_log enable row level security;
-- No anon/authenticated policies: service role (Edge Function) only.
