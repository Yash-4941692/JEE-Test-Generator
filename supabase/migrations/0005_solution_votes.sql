-- 0005: students decide whether an AI-written solution is kept
--
-- The generator no longer writes its own output into public.questions. A solution
-- becomes the question's solution only when the student reading it says it is
-- correct, and it is labelled 'ai_confirmed' from then on.
--
-- Every student who opens a stored solution is asked the same question. A vote is
-- one row per (question, student) — voting twice replaces your earlier vote rather
-- than adding to it. When the "not correct" votes outnumber the "correct" ones the
-- solution is dropped back to 'none', and all votes for it are cleared so the next
-- generated solution starts with a clean tally.

alter table public.questions drop constraint if exists questions_solution_status_chk;
alter table public.questions
  add constraint questions_solution_status_chk
  check (
    solution_status in ('none', 'official', 'ai_verified', 'ai_unverified', 'ai_mismatch', 'ai_confirmed')
  );

create table if not exists public.app_config (
  key text primary key,
  value text not null
);
alter table public.app_config enable row level security;

create table if not exists public.solution_votes (
  question_id text not null references public.questions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  verdict text not null check (verdict in ('correct', 'wrong')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (question_id, user_id)
);

alter table public.solution_votes enable row level security;

-- A student may read their own vote (so the panel can show what they said last
-- time). There is deliberately no insert/update/delete policy: votes are only
-- written through the functions below, which read auth.uid() themselves.
drop policy if exists "solution_votes_select_own" on public.solution_votes;
create policy "solution_votes_select_own" on public.solution_votes
  for select using (auth.uid() = user_id);

-- Save a freshly generated solution after a student confirms it.
-- Returns 'saved' | 'exists' (identical text already stored) | 'conflict'
-- (a different solution is stored) | 'refused'.
create or replace function public.confirm_solution(p_id text, p_solution text, p_token text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  uid uuid := auth.uid();
  expected text;
  existing text;
begin
  if uid is null then
    return 'refused';
  end if;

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
         solution_status = 'ai_confirmed'
   where id = p_id;

  -- The confirming student opens the tally: one correct vote, nobody else's yet.
  delete from public.solution_votes where question_id = p_id;
  insert into public.solution_votes (question_id, user_id, verdict)
  values (p_id, uid, 'correct')
  on conflict (question_id, user_id) do update set verdict = 'correct', updated_at = now();

  return 'saved';
end;
$$;

-- Record a student's verdict on an already stored solution and apply the tally.
-- Returns jsonb: { status: 'kept'|'deleted'|'no_solution'|'missing'|'invalid'|'unauthenticated',
--                  correct: n, wrong: n }
create or replace function public.vote_solution(p_id text, p_verdict text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  uid uuid := auth.uid();
  stored boolean;
  correct_count integer;
  wrong_count integer;
begin
  if uid is null then
    return jsonb_build_object('status', 'unauthenticated', 'correct', 0, 'wrong', 0);
  end if;
  if p_verdict not in ('correct', 'wrong') then
    return jsonb_build_object('status', 'invalid', 'correct', 0, 'wrong', 0);
  end if;

  select coalesce(btrim(solution_latex), '') <> '' into stored
    from public.questions where id = p_id
    for update;
  if not found then
    return jsonb_build_object('status', 'missing', 'correct', 0, 'wrong', 0);
  end if;
  if not stored then
    return jsonb_build_object('status', 'no_solution', 'correct', 0, 'wrong', 0);
  end if;

  insert into public.solution_votes (question_id, user_id, verdict)
  values (p_id, uid, p_verdict)
  on conflict (question_id, user_id)
  do update set verdict = excluded.verdict, updated_at = now();

  select count(*) filter (where verdict = 'correct'), count(*) filter (where verdict = 'wrong')
    into correct_count, wrong_count
    from public.solution_votes
   where question_id = p_id;

  if wrong_count > correct_count then
    update public.questions
       set solution_latex = '',
           solution_status = 'none'
     where id = p_id;
    delete from public.solution_votes where question_id = p_id;
    return jsonb_build_object('status', 'deleted', 'correct', correct_count, 'wrong', wrong_count);
  end if;

  return jsonb_build_object('status', 'kept', 'correct', correct_count, 'wrong', wrong_count);
end;
$$;

-- The old function wrote solutions without asking anyone. Superseded by the two
-- above; drop it so nothing can quietly store unconfirmed text again.
drop function if exists public.store_ai_solution(text, text, text, text);

revoke all on function public.confirm_solution(text, text, text) from public, anon;
revoke all on function public.vote_solution(text, text) from public, anon;
grant execute on function public.confirm_solution(text, text, text) to authenticated;
grant execute on function public.vote_solution(text, text) to authenticated;
