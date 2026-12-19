-- ---------------------------------------------------------------------------
-- Drop the obsolete 3-argument store_solution_draft(text, text, text) overload.
--
-- Migration 0014 added p_provider/p_model with DEFAULT NULL, which in
-- PostgreSQL creates a 5-argument overload alongside the original 3-argument
-- signature. Any caller omitting p_provider/p_model (like the admin health
-- probe) hit ERROR 42725: function is not unique. Dropping the old 3-arg
-- overload lets the 5-arg function serve both 3-arg and 5-arg callers.
-- ---------------------------------------------------------------------------

drop function if exists public.store_solution_draft(text, text, text);
