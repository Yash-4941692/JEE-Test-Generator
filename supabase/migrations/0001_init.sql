-- ============================================================================
-- JEE Main PYQ Paper Generator & Smart Mock Test Platform
-- Schema, Row-Level Security, Storage bucket + policies
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. user_profiles
-- ---------------------------------------------------------------------------
create table if not exists public.user_profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  email             text,
  is_admin          boolean not null default false,
  selected_chapters jsonb not null default '[]'::jsonb,
  marking_pattern   text not null default '2025_2026'
                    check (marking_pattern in ('2025_2026', 'pre_2025')),
  updated_at        timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

-- Security-definer helper: reads is_admin without triggering recursive RLS.
create or replace function public.is_admin(uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select p.is_admin from public.user_profiles p where p.id = uid), false);
$$;

grant execute on function public.is_admin(uuid) to anon, authenticated, service_role;

create policy "profiles_select_own"
  on public.user_profiles for select to authenticated
  using (auth.uid() = id);

create policy "profiles_insert_own"
  on public.user_profiles for insert to authenticated
  with check (auth.uid() = id and is_admin = false);

create policy "profiles_update_own"
  on public.user_profiles for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

create policy "profiles_admin_select_all"
  on public.user_profiles for select to authenticated
  using (public.is_admin());

create policy "profiles_admin_update_all"
  on public.user_profiles for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Guard: users may never escalate their own is_admin flag.
create or replace function public.tg_guard_profile_admin()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('app.bypass_admin_guard', true), '') = '1' then
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'INSERT' then
    if auth.uid() is not null and not public.is_admin() and new.is_admin then
      raise exception 'is_admin may only be set by an administrator';
    end if;
  elsif new.is_admin is distinct from old.is_admin then
    if auth.uid() is not null and not public.is_admin() then
      raise exception 'is_admin is read-only';
    end if;
  end if;

  new.id := old.id;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists guard_profile_admin on public.user_profiles;
create trigger guard_profile_admin
  before update on public.user_profiles
  for each row execute function public.tg_guard_profile_admin();

-- Auto-create a profile row for every new auth user.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.user_profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- One-time bootstrap: the very first signed-in user can claim admin.
create or replace function public.claim_admin()
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
  admin_exists boolean;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select exists (select 1 from public.user_profiles where is_admin) into admin_exists;
  if admin_exists then
    raise exception 'An administrator already exists. Ask an existing admin to grant you access.';
  end if;

  perform set_config('app.bypass_admin_guard', '1', true);
  update public.user_profiles set is_admin = true, updated_at = now() where id = uid;
  return true;
end;
$$;

grant execute on function public.claim_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. questions
-- ---------------------------------------------------------------------------
create table if not exists public.questions (
  id              text primary key,
  year            integer not null check (year between 2002 and 2100),
  session         text not null check (session in ('Session 1', 'Session 2')),
  exam_date       text not null default '',
  shift           text not null default '',
  subject         text not null check (subject in ('Physics', 'Chemistry', 'Mathematics')),
  chapter         text not null,
  concept         text not null default '',
  concept_cluster text not null default '',
  type            text not null check (type in ('MCQ', 'NUMERICAL')),
  difficulty      text not null check (difficulty in ('Easy', 'Moderate', 'Hard')),
  statement_latex text not null,
  options_json    jsonb not null default '{}'::jsonb,
  correct_answer  text not null,
  solution_latex  text not null default '',
  diagram_urls    jsonb not null default '[]'::jsonb,
  diagram_status  text not null default 'none'
                  check (diagram_status in ('none', 'attached', 'missing_original')),
  source_ref      text not null default '',
  created_at      timestamptz not null default now()
);

create index if not exists questions_subject_chapter_idx on public.questions (subject, chapter);
create index if not exists questions_year_idx on public.questions (year);
create index if not exists questions_type_idx on public.questions (type);
create index if not exists questions_difficulty_idx on public.questions (difficulty);
create index if not exists questions_cluster_idx on public.questions (subject, concept_cluster);

alter table public.questions enable row level security;

-- Public (guest + signed-in) read access.
create policy "questions_public_read"
  on public.questions for select to anon, authenticated
  using (true);

create policy "questions_admin_insert"
  on public.questions for insert to authenticated
  with check (public.is_admin());

create policy "questions_admin_update"
  on public.questions for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "questions_admin_delete"
  on public.questions for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 3. active_mocks
-- ---------------------------------------------------------------------------
create table if not exists public.active_mocks (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  mock_state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.active_mocks enable row level security;

create policy "active_mocks_select_own"
  on public.active_mocks for select to authenticated
  using (auth.uid() = user_id);

create policy "active_mocks_insert_own"
  on public.active_mocks for insert to authenticated
  with check (auth.uid() = user_id);

create policy "active_mocks_update_own"
  on public.active_mocks for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "active_mocks_delete_own"
  on public.active_mocks for delete to authenticated
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 4. mock_attempts
-- ---------------------------------------------------------------------------
create table if not exists public.mock_attempts (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  title            text not null default 'Mock Test',
  is_partial       boolean not null default false,
  total_marks      integer not null default 0,
  max_marks        integer not null default 300,
  correct          integer not null default 0,
  incorrect        integer not null default 0,
  unattempted      integer not null default 0,
  accuracy         integer not null default 0,
  time_spent_sec   integer not null default 0,
  subject_scores   jsonb not null default '{}'::jsonb,
  question_results jsonb not null default '[]'::jsonb,
  created_at       timestamptz not null default now()
);

create index if not exists mock_attempts_user_idx on public.mock_attempts (user_id, created_at desc);

alter table public.mock_attempts enable row level security;

create policy "mock_attempts_select_own"
  on public.mock_attempts for select to authenticated
  using (auth.uid() = user_id);

create policy "mock_attempts_insert_own"
  on public.mock_attempts for insert to authenticated
  with check (auth.uid() = user_id);

create policy "mock_attempts_update_own"
  on public.mock_attempts for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "mock_attempts_delete_own"
  on public.mock_attempts for delete to authenticated
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 5. generated_papers
-- ---------------------------------------------------------------------------
create table if not exists public.generated_papers (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  title        text not null default 'Generated Paper',
  mode         text not null default 'practice',
  subject_scope text not null default 'Combined PCM',
  question_ids jsonb not null default '[]'::jsonb,
  created_at   timestamptz not null default now()
);

create index if not exists generated_papers_user_idx on public.generated_papers (user_id, created_at desc);

alter table public.generated_papers enable row level security;

create policy "generated_papers_select_own"
  on public.generated_papers for select to authenticated
  using (auth.uid() = user_id);

create policy "generated_papers_insert_own"
  on public.generated_papers for insert to authenticated
  with check (auth.uid() = user_id);

create policy "generated_papers_update_own"
  on public.generated_papers for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "generated_papers_delete_own"
  on public.generated_papers for delete to authenticated
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 6. Read-only analytics views (respect RLS via security_invoker)
-- ---------------------------------------------------------------------------
create or replace view public.chapter_question_counts
with (security_invoker = true) as
select
  subject,
  chapter,
  count(*)::int                                             as total,
  count(*) filter (where type = 'MCQ')::int                 as mcq,
  count(*) filter (where type = 'NUMERICAL')::int           as numerical,
  min(year)::int                                            as first_year,
  max(year)::int                                            as last_year,
  count(distinct year)::int                                 as years_covered
from public.questions
group by subject, chapter;

create or replace view public.concept_cluster_counts
with (security_invoker = true) as
select
  subject,
  chapter,
  concept_cluster,
  count(*)::int                       as occurrences,
  count(distinct year)::int           as years_seen,
  min(year)::int                      as first_year,
  max(year)::int                      as last_year,
  array_agg(distinct year order by year)::int[] as years
from public.questions
where concept_cluster <> ''
group by subject, chapter, concept_cluster;

grant select on public.chapter_question_counts to anon, authenticated;
grant select on public.concept_cluster_counts to anon, authenticated;
grant select on public.questions to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Storage bucket: question-diagrams (public read, admin write)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'question-diagrams',
  'question-diagrams',
  true,
  5242880,
  array['image/webp', 'image/png', 'image/jpeg']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg'];

drop policy if exists "question_diagrams_public_read" on storage.objects;
create policy "question_diagrams_public_read"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'question-diagrams');

drop policy if exists "question_diagrams_admin_insert" on storage.objects;
create policy "question_diagrams_admin_insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'question-diagrams' and public.is_admin());

drop policy if exists "question_diagrams_admin_update" on storage.objects;
create policy "question_diagrams_admin_update"
  on storage.objects for update to authenticated
  using (bucket_id = 'question-diagrams' and public.is_admin())
  with check (bucket_id = 'question-diagrams' and public.is_admin());

drop policy if exists "question_diagrams_admin_delete" on storage.objects;
create policy "question_diagrams_admin_delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'question-diagrams' and public.is_admin());
