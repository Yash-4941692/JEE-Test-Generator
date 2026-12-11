-- 0003: profile insert hardening
--
-- Allow-listed accounts are created by the signup trigger with is_admin = true, which the
-- old insert policy (`with check is_admin = false`) would reject on the client-side
-- fallback insert. The trigger now *decides* is_admin itself, so the policy only has to
-- prove the row belongs to the caller — and self-elevation stays impossible.

drop policy if exists profiles_insert_own on public.user_profiles;
create policy profiles_insert_own on public.user_profiles
  for insert with check (auth.uid() = id);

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
  else
    -- never trust a client-supplied flag; only a current admin may mark others
    new.is_admin := coalesce(public.is_admin(), false);
  end if;
  return new;
end;
$$;
