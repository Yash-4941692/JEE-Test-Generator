-- 0006: a verified AI solution is kept as soon as it is written, and a student
-- votes exactly once.
--
-- 0005 only stored a solution when the first reader said it was correct, so
-- closing and reopening the question regenerated the whole thing (two model
-- calls, a different wording) even when nobody had objected to it. That is now
-- the server's job: /api/solutions writes the verified draft through
-- store_solution_draft, marked 'ai_unverified', and every later reader gets that
-- same text back without another generation.
--
-- Voting stays one row per (question, student), but the row can no longer be
-- changed: a second tap returns 'already_voted' instead of replacing the first
-- verdict. The solution is still deleted when "not correct" outnumbers
-- "correct", and with zero votes it simply stays.

-- Save a solution the generator wrote and checked against the answer key.
-- Returns 'stored' | 'exists' (same text already there) | 'conflict' (a different
-- solution is stored) | 'refused'.
create or replace function public.store_solution_draft(p_id text, p_solution text, p_token text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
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
         solution_status = 'ai_unverified'
   where id = p_id;

  return 'stored';
end;
$$;

-- One verdict per student. A correct verdict on an unconfirmed draft promotes it
-- to 'ai_confirmed'; "not correct" votes are counted and can delete the solution.
-- Returns jsonb: { status: 'kept'|'deleted'|'already_voted'|'no_solution'|'missing'|'invalid'|'unauthenticated',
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
  already boolean;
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

  select exists (
    select 1 from public.solution_votes where question_id = p_id and user_id = uid
  ) into already;

  if already then
    select count(*) filter (where verdict = 'correct'), count(*) filter (where verdict = 'wrong')
      into correct_count, wrong_count
      from public.solution_votes
     where question_id = p_id;
    return jsonb_build_object('status', 'already_voted', 'correct', correct_count, 'wrong', wrong_count);
  end if;

  insert into public.solution_votes (question_id, user_id, verdict)
  values (p_id, uid, p_verdict);

  if p_verdict = 'correct' then
    update public.questions
       set solution_status = 'ai_confirmed'
     where id = p_id
       and solution_status in ('ai_unverified', 'ai_verified', 'ai_mismatch');
  end if;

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

revoke all on function public.store_solution_draft(text, text, text) from public, anon;
grant execute on function public.store_solution_draft(text, text, text) to authenticated;
