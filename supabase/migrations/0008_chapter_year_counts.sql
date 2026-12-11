-- 0008: how many questions each chapter has, per exam year
--
-- The paper generator and the Sunday mock can now be narrowed to a set of years
-- ("only 2019 onwards", "everything except 2020"). The picker has to show which
-- years actually exist for the chapters in scope, with counts, before anything
-- is generated — so that information needs to be one cheap query rather than a
-- scan of the question rows themselves.
--
-- Same shape as `chapter_question_counts`, one row per (chapter, year).

create or replace view public.chapter_year_counts
with (security_invoker = true) as
select
  subject,
  chapter,
  year::int                                                as year,
  count(*)::int                                            as total,
  count(*) filter (where type = 'MCQ')::int                as mcq,
  count(*) filter (where type = 'NUMERICAL')::int          as numerical
from public.questions
group by subject, chapter, year;

grant select on public.chapter_year_counts to anon, authenticated;
