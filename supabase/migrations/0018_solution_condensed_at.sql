-- ---------------------------------------------------------------------------
-- Track when verbose existing AI solutions have been condensed into short
-- exam-key form so the background pass never loops over already-processed rows.
-- ---------------------------------------------------------------------------

alter table public.questions
  add column if not exists solution_condensed_at timestamptz;

comment on column public.questions.solution_condensed_at is
  'When an existing verbose AI solution was checked or condensed into crisp exam-key form.';

create index if not exists questions_gemini_uncondensed_idx
  on public.questions (id)
  where solution_condensed_at is null
    and (solution_provider = 'gemini' or solution_model ilike '%gemini%');
