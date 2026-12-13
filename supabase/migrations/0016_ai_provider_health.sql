-- ---------------------------------------------------------------------------
-- Provider health that outlives one server instance.
--
-- The router keeps a health map in memory: a provider that answers 429 rests
-- for a minute, one that refuses the account rests for an hour. That is enough
-- inside a single run, and useless across them — Vercel starts a new instance
-- whenever it feels like it, so the next run tries the same dead provider first
-- and prints the same error the owner just read.
--
-- This table is that map, shared. It is a *hint*, never a gate: a cooling
-- provider is still tried once the healthy ones are exhausted, because a stale
-- row must never be able to stop a solution being written. Writing is
-- best-effort — the router never waits on it and never fails because of it.
--
-- No grants to anon or authenticated: this is routing state for the server's
-- service role, and a student has no business reading which vendor is resting.
-- ---------------------------------------------------------------------------

create table if not exists public.ai_provider_health (
  provider text primary key,
  cooling_until timestamptz,
  last_ok_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);

comment on table public.ai_provider_health is
  'Cross-instance AI provider cool-downs and last success, written by lib/ai/health.ts as a hint for ordering.';

alter table public.ai_provider_health enable row level security;

revoke all on public.ai_provider_health from anon;
revoke all on public.ai_provider_health from authenticated;
revoke all on public.ai_provider_health from public;
grant all on public.ai_provider_health to service_role;
