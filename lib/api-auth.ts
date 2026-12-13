import { authenticateRequest, createSupabaseServerClient } from "./supabase/server";

/**
 * Is the caller an administrator?
 *
 * Two ways in, because there are two ways a browser reaches these routes:
 *
 *   - a `Authorization: Bearer …` header, which the admin tools send;
 *   - the session cookie, which a plain `fetch("/api/…")` already carries.
 *
 * Checking only the header meant an admin tool that forgot to attach a token
 * was told "Administrators only" while the owner was signed in on screen — the
 * owner should never be locked out of their own admin panel by a missing
 * header.
 */
export async function isAdminRequest(request: Request): Promise<boolean> {
  if (request.headers.get("authorization")) {
    const auth = await authenticateRequest(request).catch(() => null);
    if (auth && auth.ok) return auth.isAdmin;
  }

  try {
    const client = await createSupabaseServerClient();
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return false;
    const { data: profile } = await client
      .from("user_profiles")
      .select("is_admin")
      .eq("id", data.user.id)
      .maybeSingle();
    return Boolean(profile?.is_admin);
  } catch {
    return false;
  }
}

/** The signed-in user, or null for a guest. Cookie first, header as backup. */
export async function currentUserId(request: Request): Promise<string | null> {
  const auth = await authenticateRequest(request).catch(() => null);
  if (auth && auth.ok) return auth.userId;
  try {
    const client = await createSupabaseServerClient();
    const { data } = await client.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}
