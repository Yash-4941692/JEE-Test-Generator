-- 0010: the solution pipeline — a durable queue behind the solution writer
--
-- Until now every solution was written because somebody clicked something. A
-- question whose solution was withheld for formatting or for disagreeing with
-- the key therefore got rewritten on the next click, forever, and there was no
-- way to see how much of the bank still had no worked solution.
--
-- `solution_jobs` is one row per question that needs work (plus one per question
-- that has been written, so the admin report can count it). The writer records
-- every outcome here:
--
--   pending → claimed by a worker  → done | failed
--   failed  → retried only when the admin asks, or by the retry RPC
--
-- Two consequences matter:
--   * a question that failed twice is never rewritten just because a student
--     opened the paper again (`solution_job_gate`), and
--   * the backlog can be drained in the background, in small batches, by a
--     server route that the admin's browser pings while the site is open.
--
-- The queue is invisible to students: only an admin can read it.

create table if not exists public.solution_jobs (
  question_id text primary key references public.questions (id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  attempts    int  not null default 0,
  note        text,
  claimed_at  timestamptz,
  finished_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists solution_jobs_status_idx on public.solution_jobs (status, created_at);
create index if not exists solution_jobs_finished_idx on public.solution_jobs (finished_at desc nulls last);

alter table public.solution_jobs enable row level security;

drop policy if exists "solution_jobs_admin_read" on public.solution_jobs;
create policy "solution_jobs_admin_read"
  on public.solution_jobs for select to authenticated
  using (public.is_admin());

grant select on public.solution_jobs to authenticated;

-- Pause switch: absent or 'on' means the pipeline runs.
insert into public.app_config (key, value)
values ('solution_worker', 'on')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Authorization: the admin's session, or the server-held token (the same one
-- `store_solution_draft` uses, so nothing new has to be configured).
-- ---------------------------------------------------------------------------
create or replace function public.solution_token_valid(p_token text)
returns boolean
language sql
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.app_config
     where key = 'solution_token' and value = p_token
  );
$$;

create or replace function public.solution_worker_allowed(p_token text)
returns boolean
language sql
security definer
set search_path to 'public'
as $$
  select coalesce(public.is_admin(), false) or public.solution_token_valid(p_token);
$$;

revoke all on function public.solution_token_valid(text) from public, anon, authenticated;
revoke all on function public.solution_worker_allowed(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Queue maintenance
-- ---------------------------------------------------------------------------

-- Every question with no stored solution gets a row. New questions are picked
-- up by the next run, which is what keeps the bank covered after an import.
create or replace function public.enqueue_missing_solutions(p_token text, p_limit int default 500)
returns int
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  inserted int;
begin
  if not public.solution_worker_allowed(p_token) then
    raise exception 'not allowed';
  end if;

  insert into public.solution_jobs (question_id)
  select q.id
    from public.questions q
   where btrim(coalesce(q.solution_latex, '')) = ''
     and not exists (
       select 1 from public.solution_jobs j where j.question_id = q.id
     )
   order by q.created_at desc nulls last, q.id
   limit greatest(p_limit, 0)
  on conflict (question_id) do nothing;

  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

-- Hand out the next questions to write. `for update skip locked` means two
-- workers (two open tabs, say) never write the same question twice.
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

-- Record what the writer did. Success keeps the attempt count (the question is
-- solved); a failure adds one, and the second failure stops automatic rewrites.
create or replace function public.finish_solution_job(
  p_token text,
  p_id text,
  p_ok boolean,
  p_note text default null
)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.solution_worker_allowed(p_token) then
    return 'refused';
  end if;

  insert into public.solution_jobs (question_id, status, attempts, note, finished_at)
  values (
    p_id,
    case when p_ok then 'done' else 'failed' end,
    case when p_ok then 0 else 1 end,
    nullif(btrim(coalesce(p_note, '')), ''),
    now()
  )
  on conflict (question_id) do update
    set status      = case when p_ok then 'done' else 'failed' end,
        attempts    = public.solution_jobs.attempts + case when p_ok then 0 else 1 end,
        note        = nullif(btrim(coalesce(p_note, '')), ''),
        finished_at = now(),
        claimed_at  = null,
        updated_at  = now();

  return 'ok';
end;
$$;

-- Asked before writing on behalf of a student: a question that already failed
-- twice is not rewritten again. This is what stops "generate solutions" from
-- paying for the same broken answer on every click.
create or replace function public.solution_job_gate(p_token text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  row_status text;
  row_attempts int;
  row_note text;
begin
  if not public.solution_worker_allowed(p_token) then
    return jsonb_build_object('skip', false, 'note', null);
  end if;

  select status, attempts, note into row_status, row_attempts, row_note
    from public.solution_jobs
   where question_id = p_id;

  if not found then
    return jsonb_build_object('skip', false, 'note', null);
  end if;

  return jsonb_build_object(
    'skip', row_status = 'failed' and row_attempts >= 2,
    'note', row_note
  );
end;
$$;

create or replace function public.retry_failed_solution_jobs(p_token text)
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
     set status = 'pending', attempts = 0, claimed_at = null, note = null, updated_at = now()
   where status = 'failed';
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.set_solution_worker(p_token text, p_on boolean)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.solution_worker_allowed(p_token) then
    return 'refused';
  end if;

  insert into public.app_config (key, value)
  values ('solution_worker', case when p_on then 'on' else 'off' end)
  on conflict (key) do update set value = excluded.value;

  return 'ok';
end;
$$;

-- ---------------------------------------------------------------------------
-- The admin's report
-- ---------------------------------------------------------------------------
create or replace function public.solution_worker_stats(p_token text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  result jsonb;
begin
  if not public.solution_worker_allowed(p_token) then
    return null;
  end if;

  select jsonb_build_object(
    'questions', (select count(*) from public.questions),
    'solved',    (select count(*) from public.questions where btrim(coalesce(solution_latex, '')) <> ''),
    'official',  (select count(*) from public.questions where solution_status = 'official'),
    'pending',   (select count(*) from public.solution_jobs where status = 'pending'),
    'running',   (select count(*) from public.solution_jobs
                   where status = 'running' and claimed_at > now() - interval '10 minutes'),
    'done',      (select count(*) from public.solution_jobs where status = 'done'),
    'failed',    (select count(*) from public.solution_jobs where status = 'failed'),
    'done_24h',  (select count(*) from public.solution_jobs
                   where status = 'done' and finished_at > now() - interval '24 hours'),
    'failed_24h',(select count(*) from public.solution_jobs
                   where status = 'failed' and finished_at > now() - interval '24 hours'),
    'paused',    coalesce((select value from public.app_config where key = 'solution_worker'), 'on') = 'off',
    'updated_at', now()
  ) into result;

  return result;
end;
$$;

create or replace function public.recent_solution_jobs(p_token text default null, p_limit int default 25)
returns table (
  question_id text,
  status text,
  attempts int,
  note text,
  finished_at timestamptz,
  subject text,
  chapter text
)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.solution_worker_allowed(p_token) then
    return;
  end if;

  return query
  select j.question_id, j.status, j.attempts, j.note, j.finished_at, q.subject, q.chapter
    from public.solution_jobs j
    left join public.questions q on q.id = j.question_id
   where j.status in ('done', 'failed')
   order by j.finished_at desc nulls last
   limit greatest(p_limit, 0);
end;
$$;

-- The token path is anon-keyed (the server holds the token), the admin path is
-- a signed-in admin. Nothing is granted to the public without a check inside.
revoke all on function public.enqueue_missing_solutions(text, int) from public;
revoke all on function public.claim_solution_jobs(text, int) from public;
revoke all on function public.finish_solution_job(text, text, boolean, text) from public;
revoke all on function public.solution_job_gate(text, text) from public;
revoke all on function public.retry_failed_solution_jobs(text) from public;
revoke all on function public.set_solution_worker(text, boolean) from public;
revoke all on function public.solution_worker_stats(text) from public;
revoke all on function public.recent_solution_jobs(text, int) from public;

grant execute on function public.enqueue_missing_solutions(text, int) to anon, authenticated;
grant execute on function public.claim_solution_jobs(text, int) to anon, authenticated;
grant execute on function public.finish_solution_job(text, text, boolean, text) to anon, authenticated;
grant execute on function public.solution_job_gate(text, text) to anon, authenticated;
grant execute on function public.retry_failed_solution_jobs(text) to anon, authenticated;
grant execute on function public.set_solution_worker(text, boolean) to anon, authenticated;
grant execute on function public.solution_worker_stats(text) to anon, authenticated;
grant execute on function public.recent_solution_jobs(text, int) to anon, authenticated;

-- The background worker runs on the deployment's anon key: there is no service
-- key in the Vercel environment, and adding one just to write a solution would
-- skip every check `store_solution_draft` makes. The token argument is the
-- protection — exactly as it already was for the on-demand route — so the
-- function has to be executable by anon for the pipeline to persist anything.
grant execute on function public.store_solution_draft(text, text, text) to anon;
