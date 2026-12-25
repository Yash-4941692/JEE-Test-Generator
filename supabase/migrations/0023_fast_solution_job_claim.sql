-- ---------------------------------------------------------------------------
-- Speed up claim_solution_jobs(..., p_include_diagrams => false) and
-- enqueue_missing_solutions from multi-second full-table TOAST scans (>8s
-- statement timeouts) to sub-10ms index scans.
-- ---------------------------------------------------------------------------

create index if not exists solution_jobs_pending_claim_idx
  on public.solution_jobs (attempts, created_at, question_id)
  where status = 'pending';

create index if not exists solution_jobs_running_claimed_idx
  on public.solution_jobs (claimed_at)
  where status = 'running';

create index if not exists questions_no_diagrams_idx
  on public.questions (id)
  where jsonb_array_length(coalesce(diagram_urls, '[]'::jsonb)) = 0;

create index if not exists questions_diagram_len_idx
  on public.questions ((jsonb_array_length(coalesce(diagram_urls, '[]'::jsonb))));

create index if not exists questions_missing_solution_idx
  on public.questions (created_at desc nulls last, id)
  where btrim(coalesce(solution_latex, '')) = '';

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

  if p_include_diagrams then
    return query
    with picked as (
      select j.question_id
        from public.solution_jobs j
       where j.status = 'pending'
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
  else
    return query
    with picked as (
      select j.question_id
        from public.solution_jobs j
       where j.status = 'pending'
         and exists (
           select 1
             from public.questions q
            where q.id = j.question_id
              and jsonb_array_length(coalesce(q.diagram_urls, '[]'::jsonb)) = 0
         )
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
  end if;
end;
$$;
