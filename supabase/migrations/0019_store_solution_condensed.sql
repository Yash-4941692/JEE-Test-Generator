-- ---------------------------------------------------------------------------
-- Mark newly stored solutions as already processed by the prompt/vision
-- pipeline so the background diagram/Gemini cleanup pass only visits older
-- pre-fix rows.
-- ---------------------------------------------------------------------------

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
         solution_written_at = now(),
         solution_condensed_at = now()
   where id = p_id;

  return 'stored';
end;
$function$;
