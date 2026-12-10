"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Icon } from "@/components/icons";
import { Notice, Spinner } from "@/components/ui";

export function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { user, loading } = useAuth();
  const nextPath = params.get("next") || "/dashboard";
  const [email, setEmail] = useState("");
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [error, setError] = useState<string | null>(params.get("error") ? "Sign-in could not be completed. Please try again." : null);

  // If a session appears (e.g. another tab signed in), move on automatically.
  useEffect(() => {
    if (!loading && user) router.replace(nextPath);
  }, [user, loading, nextPath, router]);

  const redirectTo = () => {
    const origin = window.location.origin;
    return `${origin}/auth/callback?next=${encodeURIComponent(nextPath)}`;
  };

  async function signInWithGoogle() {
    setError(null);
    setLoadingGoogle(true);
    try {
      const sb = supabaseBrowser();
      const { error: oauthError } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: redirectTo(), queryParams: { prompt: "select_account" } },
      });
      if (oauthError) throw oauthError;
      // Browser redirects to Google.
    } catch (e) {
      setError(
        e instanceof Error
          ? `${e.message} — the Google provider must be enabled in your Supabase dashboard.`
          : "Google sign-in failed.",
      );
      setLoadingGoogle(false);
    }
  }

  async function signInWithEmail(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError("Enter a valid email address.");
      return;
    }
    setLoadingEmail(true);
    try {
      const sb = supabaseBrowser();
      const { error: otpError } = await sb.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: redirectTo(), shouldCreateUser: true },
      });
      if (otpError) throw otpError;
      setEmailSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the sign-in link.");
    } finally {
      setLoadingEmail(false);
    }
  }

  return (
    <div>
      <h2 className="text-2xl font-bold tracking-tight">Sign in</h2>
      <p className="mt-1.5 text-sm muted">
        Sync your chapters, active mock and history to the cloud.
      </p>

      {emailSent ? (
        <div className="mt-6">
          <Notice tone="success" title="Check your inbox" icon="mail">
            A sign-in link is on its way to <strong>{email}</strong>. Open it on this device to finish
            signing in.
          </Notice>
          <button className="btn btn-secondary mt-4 w-full" onClick={() => setEmailSent(false)}>
            Use a different email
          </button>
        </div>
      ) : (
        <>
          <button className="btn btn-secondary mt-6 w-full py-3" onClick={signInWithGoogle} disabled={loadingGoogle}>
            {loadingGoogle ? <Spinner size={16} /> : <Icon name="google" size={17} />}
            Continue with Google
          </button>

          <div className="my-5 flex items-center gap-3 text-xs muted">
            <span className="h-px flex-1" style={{ backgroundColor: "var(--border)" }} />
            or use email
            <span className="h-px flex-1" style={{ backgroundColor: "var(--border)" }} />
          </div>

          <form onSubmit={signInWithEmail} className="space-y-3">
            <div>
              <label className="label" htmlFor="email">
                Email address
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                className="input"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary w-full" disabled={loadingEmail}>
              {loadingEmail ? <Spinner size={16} /> : <Icon name="mail" size={16} />}
              Email me a magic link
            </button>
          </form>
        </>
      )}

      {error && (
        <div className="mt-4">
          <Notice tone="danger" icon="alert">{error}</Notice>
        </div>
      )}

      <div className="mt-6 rounded-xl border px-4 py-3 text-sm" style={{ borderColor: "var(--border)" }}>
        <p className="flex items-center gap-2 font-medium">
          <Icon name="cloud" size={15} /> Not ready to sign in?
        </p>
        <p className="mt-1 text-xs muted">
          Guest mode stores chapters, mock progress, papers and history in this browser.
        </p>
        <button className="btn btn-ghost btn-sm mt-2 px-0" onClick={() => router.push(nextPath)}>
          Continue as guest <Icon name="arrowRight" size={14} />
        </button>
      </div>

      <p className="mt-4 text-center text-xs muted">
        <Link href="/" className="link">Back to home</Link>
      </p>
    </div>
  );
}
