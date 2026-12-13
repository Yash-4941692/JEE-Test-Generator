-- 0011: the pipeline's pause switch has to stop the pipeline
--
-- `set_solution_worker('off')` flipped a config row that nothing read, so the
-- admin could "pause" and watch the queue keep draining. The switch belongs in
-- the claim: no claim, no work. An explicit request from a student or a paper
-- export still writes its own solution — pausing the background drain is not
-- pausing the site.

create or replace function public.claim_solution_jobs(p_token text, p_limit int default 6)
returns table (question_id text, attempts int)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.solution_worker_allowed(p_token) then
    raise exception 'not allowed';
  end if;

  if coalesce((select value from public.app_config where key = 'solution_worker'), 'on') = 'off' then
    return;
  end if;

  -- A browser that closed mid-batch must not hold its questions forever.
  update public.solution_jobs
     set status = 'pending', claimed_at = null, updated_at = now()
   where status = 'running'
     and claimed_at < now() - interval '10 minutes';

  return query
  with picked as (
    select j.question_id
      from public.solution_jobs j
     where j.status = 'pending'
     order by j.created_at asc, j.question_id
     limit greatest(p_limit, 0)
     for update skip locked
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
