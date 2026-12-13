-- ---------------------------------------------------------------------------
-- Record which model wrote a solution, and when.
--
-- The owner's question is "how did the new models write this?", and until now
-- the database could not answer it: `questions.solution_latex` held the text and
-- `solution_status` held how much it can be trusted, but nothing said whether it
-- came from Gemini, Groq, OpenRouter or Mistral, or which model inside that
-- provider answered. With four vendors and eight models in the chain, "which one
-- wrote this" is the first thing anyone reading the bank wants to know.
--
-- Three columns, all nullable, so the 364 solutions written before this change
-- simply read "written before this was recorded" instead of lying about it.
-- ---------------------------------------------------------------------------

alter table public.questions
  add column if not exists solution_provider text,
  add column if not exists solution_model text,
  add column if not exists solution_written_at timestamptz;

comment on column public.questions.solution_provider is
  'AI provider id that wrote solution_latex (gemini, groq, openrouter, mistral…). Null for official and pre-provenance rows.';
comment on column public.questions.solution_model is
  'Model id inside that provider, e.g. openai/gpt-oss-120b or gemini-3.5-flash.';
comment on column public.questions.solution_written_at is
  'When solution_latex was first stored.';

-- The two new arguments default to null so any caller that has not been updated
-- keeps working exactly as before; `p_written_at` is not exposed at all, because
-- the server's clock is the only one worth trusting here.
create or replace function public.store_solution_draft(
  p_id text,
  p_solution text,
  p_token text,
  p_provider text default null,
  p_model text default null
)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  expected text;
  existing text;
begin
  select value into expected from public.app_config where key = 'solution_token';
  if expected is null or p_token is distinct from expected then
    return 'refused';
  end if;

  if p_id is null or btrim(p_id) = '' or p_solution is null or length(btrim(p_solution)) < 20 then
    return 'refused';
  end if;

  select coalesce(btrim(solution_latex), '') into existing
    from public.questions where id = p_id
    for update;
  if not found then
    return 'refused';
  end if;

  if existing <> '' then
    return case when existing = btrim(p_solution) then 'exists' else 'conflict' end;
  end if;

  update public.questions
     set solution_latex = btrim(p_solution),
         solution_status = 'ai_unverified',
         solution_provider = nullif(btrim(coalesce(p_provider, '')), ''),
         solution_model = nullif(btrim(coalesce(p_model, '')), ''),
         solution_written_at = now()
   where id = p_id;

  return 'stored';
end;
$function$;

-- Reading the bank back, newest first, is what the admin viewer does; without
-- this index it walks 6,000 rows every time the owner scrolls a page.
create index if not exists questions_solution_written_at_idx
  on public.questions (solution_written_at desc nulls last)
  where coalesce(btrim(solution_latex), '') <> '';
