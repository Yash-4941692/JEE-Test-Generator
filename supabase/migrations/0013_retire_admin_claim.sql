-- ---------------------------------------------------------------------------
-- Retire the self-service admin claim.
--
-- 0001 shipped `claim_admin()`: a SECURITY DEFINER function that let the very
-- first signed-in user make themselves an administrator. It was there to
-- bootstrap a brand-new project, and it is wrong. A privilege that grants
-- itself is not a privilege, and the page that offered it also printed the SQL
-- to copy — which told any curious visitor exactly how admin access is handed
-- out.
--
-- The role is granted by the owner in the database, deliberately, one row at a
-- time. Nothing in the app may do it, so the function goes.
-- ---------------------------------------------------------------------------

revoke execute on function public.claim_admin() from authenticated;
revoke execute on function public.claim_admin() from anon;
revoke execute on function public.claim_admin() from public;
drop function if exists public.claim_admin();

-- Belt and braces: the profile guard already refuses to let a user raise their
-- own flag, and it stays in place.
