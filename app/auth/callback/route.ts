import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { readAuthError } from "@/lib/auth-errors";

export const dynamic = "force-dynamic";

type OtpType = "email" | "magiclink" | "signup" | "recovery" | "invite" | "email_change";

const OTP_TYPES: OtpType[] = ["email", "magiclink", "signup", "recovery", "invite", "email_change"];

/**
 * Completes sign-in on the server: the PKCE code (Google) or the token hash
 * (email link) is redeemed here, and the session cookies are set on the
 * response. Nothing about the exchange depends on a script running in the
 * browser, and every failure is sent to /login with its real reason attached
 * instead of being swallowed.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const origin = url.origin;
  const requested = url.searchParams.get("next") ?? "/dashboard";
  const next = requested.startsWith("/") ? requested : "/dashboard";

  const back = (error: string, description: string) => {
    const params = new URLSearchParams({ error, error_description: description });
    return NextResponse.redirect(`${origin}/login?${params.toString()}`);
  };

  const reported = readAuthError(url);
  if (reported) {
    return back(reported.code ?? "auth_error", reported.description ?? "The sign-in was refused before it reached this site.");
  }

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const rawType = url.searchParams.get("type");
  const otpType = OTP_TYPES.includes((rawType ?? "") as OtpType) ? (rawType as OtpType) : null;

  if (!code && !(tokenHash && otpType)) {
    return back(
      "auth_no_token",
      "This page was opened without a sign-in token. Start again from the sign-in page.",
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return back("auth_not_configured", "Supabase is not configured on this deployment.");

  const cookieStore = await cookies();
  const supabase = createServerClient(supabaseUrl, anonKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (items) => {
        for (const { name, value, options } of items) {
          try {
            cookieStore.set(name, value, options);
          } catch {
            // Read-only cookie context: the session is still created, the
            // redirect below carries the user to the app which will refresh.
          }
        }
      },
    },
  });

  const failure = code
    ? (await supabase.auth.exchangeCodeForSession(code)).error
    : (await supabase.auth.verifyOtp({ token_hash: tokenHash!, type: otpType! })).error;

  if (failure) {
    // A second tab (or a double-click) may have already redeemed the same code.
    // If a session exists now, the sign-in did succeed — carry on rather than
    // showing an error for a login that worked.
    const { data } = await supabase.auth.getUser();
    if (!data.user) return back("auth_exchange_failed", failure.message);
  }

  return NextResponse.redirect(`${origin}${next}`);
}
