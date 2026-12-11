-- 0009: feedback and issue reports, plus the admin inbox that triages them
--
-- Anyone can write — guests included, because the person most likely to notice
-- a broken question is a student who has not made an account. Signed-in writers
-- are recorded; a guest row simply has no user_id, and the insert policy refuses
-- a user_id that is not your own.
--
-- Triage lives with the admin: `status` moves through
--   new → in_progress → done | unresolved | not_required
-- and only an admin can read everything or change a status.

create table if not exists public.feedback (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users (id) on delete set null,
  email       text,
  name        text,
  kind        text not null default 'improvement',
  message     text not null,
  page        text,
  status      text not null default 'new',
  admin_note  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint feedback_kind_valid check (kind in ('improvement', 'bug', 'content', 'other')),
  constraint feedback_status_valid check (status in ('new', 'in_progress', 'done', 'unresolved', 'not_required')),
  constraint feedback_message_length check (char_length(message) between 3 and 4000)
);

create index if not exists feedback_created_idx on public.feedback (created_at desc);
create index if not exists feedback_status_idx on public.feedback (status, created_at desc);

alter table public.feedback enable row level security;

drop policy if exists "feedback_insert_any" on public.feedback;
create policy "feedback_insert_any"
  on public.feedback for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid());

drop policy if exists "feedback_select_own" on public.feedback;
create policy "feedback_select_own"
  on public.feedback for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "feedback_select_admin" on public.feedback;
create policy "feedback_select_admin"
  on public.feedback for select to authenticated
  using (public.is_admin());

drop policy if exists "feedback_update_admin" on public.feedback;
create policy "feedback_update_admin"
  on public.feedback for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant insert on public.feedback to anon, authenticated;
grant select, update on public.feedback to authenticated;
