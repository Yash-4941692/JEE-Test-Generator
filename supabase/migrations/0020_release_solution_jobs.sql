-- ---------------------------------------------------------------------------
-- Release claimed solution_jobs back to pending when every AI provider is
-- busy/rate-limited (429/503), so transient quota pauses never mark healthy
-- questions as failed ("set aside").
-- ---------------------------------------------------------------------------

create or replace function public.release_solution_jobs(p_token text, p_ids text[])
returns int
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  n int;
begin
  if not public.solution_worker_allowed(p_token) then
    raise exception 'not allowed';
  end if;

  update public.solution_jobs
     set status = 'pending',
         claimed_at = null,
         attempts = greatest(attempts - 1, 0),
         updated_at = now()
   where question_id = any(p_ids)
     and status = 'running';

  get diagnostics n = row_count;
  return n;
end;
$$;
