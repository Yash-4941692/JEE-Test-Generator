-- 0012 — lock the question bank.
--
-- Until now `questions` was public SELECT: anyone with the site's anon key could
-- ask Supabase for the whole table and skip the product entirely. The 150-cap on
-- the selection endpoint only guarded the front door while the back door stood
-- open.
--
-- Two changes close it:
--
--   1. a browser can no longer read `questions` at all. Question text now leaves
--      the server only through `/api/questions/select` (random, capped at 150)
--      and `/api/questions/by-ids` (only for an id set the server itself signed).
--      Admins keep direct read access for the admin panel.
--
--   2. a paper remembers the signature it was issued with, so it can be opened
--      again tomorrow without letting anyone ask for arbitrary ids.

alter table public.generated_papers add column if not exists question_sig text;
alter table public.mock_attempts add column if not exists question_sig text;

drop policy if exists "questions_public_read" on public.questions;

drop policy if exists "questions_admin_read" on public.questions;
create policy "questions_admin_read"
  on public.questions for select to authenticated
  using (is_admin());

-- The aggregate views are how the app learns which chapters, years and concepts
-- exist — counts, never statements. They were `security_invoker`, which means
-- they read `questions` as the caller and would now return nothing to anyone
-- but an admin. Run them as the owner instead: the aggregation is the point, and
-- a count reveals no question.
alter view public.chapter_question_counts set (security_invoker = false);
alter view public.chapter_year_counts set (security_invoker = false);
alter view public.concept_cluster_counts set (security_invoker = false);
