# H02 Admin AI Assistant (preview only)
Admin-only, read/explain. Supabase Edge Function `admin-ai-assistant` verifies JWT + admin allowlist/profile role server-side, rate limits 30/hr/admin, loads grounding constants + aggregate counts only (no client private data), cites sources, logs usage to `admin_ai_usage_log`.
Requires Supabase secret `ANTHROPIC_API_KEY` (optional `ANTHROPIC_MODEL`); without it, returns grounding-only fallback. Do not deploy function/migration to production without Carlos approval.
