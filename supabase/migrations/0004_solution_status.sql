-- 0004: provenance of the written solution on each question
--
-- 'none'          no solution stored
-- 'official'      transcribed from the official PDF solution/key
-- 'ai_verified'   AI-written, cross-checked and consistent with the printed answer key
-- 'ai_unverified' AI-written, key comparison inconclusive (manual check recommended)
-- 'ai_mismatch'   AI-written, final answer disagrees with the printed key (review before publishing)

alter table public.questions
  add column if not exists solution_status text not null default 'none';

update public.questions
   set solution_status = 'official'
 where solution_status = 'none'
   and coalesce(btrim(solution_latex), '') <> '';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'questions_solution_status_chk') then
    alter table public.questions
      add constraint questions_solution_status_chk
      check (solution_status in ('none', 'official', 'ai_verified', 'ai_unverified', 'ai_mismatch'));
  end if;
end $$;
