-- ---------------------------------------------------------------------------
-- Allow the background worker to skip diagram questions when vision-capable
-- AI providers are cooling/rate-limited while text-only providers (e.g. Groq)
-- are still available, and order claimed jobs by attempts ascending so a
-- stalled question never starves fresh jobs behind it.
-- ---------------------------------------------------------------------------

drop function if exists public.claim_solution_jobs(text, int);

create or replace function public.claim_solution_jobs(
  p_token text,
  p_limit int default 6,
  p_include_diagrams boolean default true
)
returns table (question_id text, attempts int)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.solution_worker_allowed(p_token) then
    raise exception 'not allowed';
  end if;

  -- A browser that closed or timed out mid-batch must not hold its questions forever.
  update public.solution_jobs
     set status = 'pending', claimed_at = null, updated_at = now()
   where status = 'running'
     and claimed_at < now() - interval '10 minutes';

  return query
  with picked as (
    select j.question_id
      from public.solution_jobs j
      join public.questions q on q.id = j.question_id
     where j.status = 'pending'
       and (p_include_diagrams or jsonb_array_length(coalesce(q.diagram_urls, '[]'::jsonb)) = 0)
     order by j.attempts asc, j.created_at asc, j.question_id
     limit greatest(p_limit, 0)
     for update of j skip locked
  )
  update public.solution_jobs j
     set status = 'running',
         claimed_at = now(),
         attempts = j.attempts + 1,
         updated_at = now()
    from picked p
   where j.question_id = p.question_id
  returning j.question_id, j.attempts;
end;
$$;
