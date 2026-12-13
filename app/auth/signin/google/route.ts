import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";

export const dynamic = "force-dynamic";

/**
 * Starts Google sign-in on the server.
 *
 * Doing this in the browser means the PKCE verifier is written by JavaScript
 * (`document.cookie`) and has to survive a round trip through Google. Doing it
 * here means the verifier is a real `Set-Cookie` on the navigation, and the
 * exchange in `/auth/callback` reads it from the same jar — the flow no longer
 * depends on a script running at the right moment on the right origin.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const origin = url.origin;
  const requested = url.searchParams.get("next") ?? "/dashboard";
  const next = requested.startsWith("/") ? requested : "/dashboard";

  const fail = (message: string) => {
    const params = new URLSearchParams({ error: "oauth_start_failed", error_description: message });
    return NextResponse.redirect(`${origin}/login?${params.toString()}`);
  };

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return fail("Supabase is not configured on this deployment.");

  const cookieStore = await cookies();
  const supabase = createServerClient(supabaseUrl, anonKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (items) => {
        for (const { name, value, options } of items) {
          try {
            cookieStore.set(name, value, options);
          } catch {
            // A route handler may be invoked in a context where cookies are
            // read-only; the redirect still happens and the callback reports.
          }
        }
      },
    },
  });

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
      queryParams: { prompt: "select_account" },
    },
  });

  if (error || !data?.url) return fail(error?.message ?? "Google sign-in could not be started.");
  return NextResponse.redirect(data.url);
}
