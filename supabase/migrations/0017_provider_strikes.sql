-- ---------------------------------------------------------------------------
-- Ten errors in a row, and a provider goes to the back of the queue.
--
-- The owner's rule, in his words: "if one AI gives 10 errors in a row put it last
-- in the priority between Groq, Gemini and OpenRouter". A cool-down answers "it
-- is busy right now"; this answers "it keeps failing while its neighbours work",
-- which is what a retired model id, a plan that will not serve, or an invisible
-- account-level throttle look like from here.
--
-- The streak is stored next to the cool-down so the demotion survives the
-- instance: otherwise every lambda would start each provider at zero strikes and
-- keep trying the broken one first forever.
-- ---------------------------------------------------------------------------

alter table public.ai_provider_health
  add column if not exists consecutive_failures integer not null default 0;

comment on column public.ai_provider_health.consecutive_failures is
  'Provider-level failures in a row. At 10 (DEMOTE_AFTER) the router tries this provider last; one success resets it to 0.';
