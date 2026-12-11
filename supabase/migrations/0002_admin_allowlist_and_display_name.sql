-- 0002: email-based admin bootstrap + human display names
--
-- Admins are no longer a "claim it once" ritual: any email listed in
-- public.admin_allowlist becomes an administrator automatically, both when the
-- account signs up and retroactively. The owner's email is seeded below.
--
-- `user_profiles.display_name` holds the name shown in the UI (falling back to the
-- Google name, then to a tidied email local part — see lib/user-name.ts).

alter table public.user_profiles add column if not exists display_name text;

-- Seed display names from the identity provider (Google sends `full_name`).
update public.user_profiles p
   set display_name = nullif(btrim(u.raw_user_meta_data->>'full_name'), '')
  from auth.users u
 where u.id = p.id
   and p.display_name is null
   and nullif(btrim(u.raw_user_meta_data->>'full_name'), '') is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_profiles_display_name_len') then
    alter table public.user_profiles
      add constraint user_profiles_display_name_len
      check (display_name is null or char_length(display_name) between 1 and 40);
  end if;
end $$;

create table if not exists public.admin_allowlist (
  email text primary key,
  note text,
  created_at timestamptz not null default now()
);

alter table public.admin_allowlist enable row level security;

-- Only existing admins may read or change the allow list (SQL editor always can).
drop policy if exists admin_allowlist_read on public.admin_allowlist;
create policy admin_allowlist_read on public.admin_allowlist
  for select using (public.is_admin());

drop policy if exists admin_allowlist_write on public.admin_allowlist;
create policy admin_allowlist_write on public.admin_allowlist
  for all using (public.is_admin()) with check (public.is_admin());

-- Owner account.
insert into public.admin_allowlist (email, note)
values (lower('yash4941692@gmail.com'), 'owner')
on conflict (email) do nothing;

-- New profiles whose email is allow-listed are born as admins.
create or replace function public.tg_bootstrap_admin()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if new.email is not null and exists (
    select 1 from public.admin_allowlist a where a.email = lower(new.email)
  ) then
    new.is_admin := true;
  end if;
  return new;
end;
$$;

drop trigger if exists bootstrap_admin on public.user_profiles;
create trigger bootstrap_admin
  before insert on public.user_profiles
  for each row execute function public.tg_bootstrap_admin();

-- Existing profiles (this is the line that promoted the owner account).
update public.user_profiles p
   set is_admin = true
 where p.is_admin is distinct from true
   and exists (select 1 from public.admin_allowlist a where a.email = lower(p.email));
