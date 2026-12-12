"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Icon } from "@/components/icons";
import { Notice, Spinner } from "@/components/ui";
import { describeAuthFailure, readAuthError, type AuthFailure } from "@/lib/auth-errors";

export function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { user, loading } = useAuth();
  const nextPath = params.get("next") || "/dashboard";
  const [email, setEmail] = useState("");
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [error, setError] = useState<AuthFailure | null>(null);

  // A failure can arrive either in the query string or in the fragment, and the
  // reason matters: "you cancelled at Google" and "this address is not allowed"
  // need different actions from the person reading it.
  useEffect(() => {
    const reported = readAuthError(new URL(window.location.href));
    if (reported) setError(describeAuthFailure(reported));
  }, []);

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
      setError({
        title: "Google sign-in did not start",
        message:
          "The browser could not hand you to Google. If this mentions the provider, it must be enabled in Supabase → Authentication → Providers → Google.",
        detail: e instanceof Error ? e.message : String(e ?? ""),
      });
      setLoadingGoogle(false);
    }
  }

  async function signInWithEmail(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError({ title: "Check that email", message: "That does not look like an email address." });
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
      setError(
        describeAuthFailure({
          message: err instanceof Error ? err.message : "Could not send the sign-in link.",
        }),
      );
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
        <div className="mt-4 space-y-1.5">
          <Notice tone="danger" icon="alert">{error.message}</Notice>
          {error.detail ? (
            <p className="break-words px-1 text-[11px] leading-snug muted">
              <code>{error.detail}</code>
            </p>
          ) : null}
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
