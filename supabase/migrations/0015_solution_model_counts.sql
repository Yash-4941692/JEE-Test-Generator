-- ---------------------------------------------------------------------------
-- How the written bank splits between models.
--
-- The admin solutions viewer answers "how did the new models write this?" one
-- question at a time; this answers "how much has each one written?" in a single
-- round trip. Twelve rows or fewer, so it is a group-by, not a page of counts.
--
-- Execute is revoked from `anon` and `authenticated`: this is owner diagnostics,
-- and while counts are not the bank, they are not a student's business either.
-- The app reaches it through the service role, like every other admin read.
-- ---------------------------------------------------------------------------

create or replace function public.solution_model_counts()
returns table (model text, provider text, n bigint)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select q.solution_model as model,
         q.solution_provider as provider,
         count(*)::bigint as n
    from public.questions q
   where coalesce(btrim(q.solution_latex), '') <> ''
   group by 1, 2
   order by 3 desc;
$function$;

revoke execute on function public.solution_model_counts() from anon;
revoke execute on function public.solution_model_counts() from authenticated;
revoke execute on function public.solution_model_counts() from public;
grant execute on function public.solution_model_counts() to service_role;
