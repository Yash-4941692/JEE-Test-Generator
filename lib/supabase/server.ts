import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/** Cookie-bound server client (RLS applies as the signed-in user). */
export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const cookieStore = await cookies();

  return createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a Server Component — safe to ignore, middleware refreshes.
        }
      },
    },
  });
}

/**
 * Verifies a bearer token and returns a client bound to that user's JWT.
 * Used by admin API routes so RLS + explicit is_admin checks both apply.
 */
export async function authenticateRequest(
  req: Request,
): Promise<{ ok: false; status: number; error: string } | { ok: true; userId: string; client: SupabaseClient; isAdmin: boolean }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return { ok: false, status: 401, error: "Missing bearer token" };

  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let user: { id: string } | null = null;
  try {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return { ok: false, status: 401, error: "Invalid or expired session" };
    user = data.user;
  } catch {
    return {
      ok: false,
      status: 503,
      error: "The server could not reach Supabase to verify your session. Check the server network/SSL configuration.",
    };
  }

  const { data: profile, error: profileError } = await client
    .from("user_profiles")
    .select("is_admin")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) return { ok: false, status: 500, error: profileError.message };

  return { ok: true, userId: user.id, client, isAdmin: Boolean(profile?.is_admin) };
}

/** getUser() that never throws (used by server components for optional gating). */
export async function getServerUserSafe(): Promise<{ id: string; email?: string } | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const result = await Promise.race([
      supabase.auth.getUser(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    return result?.data.user
      ? { id: result.data.user.id, email: result.data.user.email ?? undefined }
      : null;
  } catch {
    return null;
  }
}
