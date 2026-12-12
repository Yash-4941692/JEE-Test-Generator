"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { describeAuthFailure, readAuthError, type AuthFailure } from "@/lib/auth-errors";
import { Icon } from "@/components/icons";
import { Spinner } from "@/components/ui";

/**
 * Completes Supabase sign-in in the browser (PKCE code exchange or email OTP).
 * Keeping this client-side means it works behind any proxy/CDN and needs no
 * server-to-Supabase round trip.
 *
 * The browser client is created with `detectSessionInUrl: false`, so this page is
 * the single owner of the exchange — the code is redeemed exactly once and the
 * PKCE verifier is never consumed twice.
 */
export default function AuthCallbackPage() {
  return (
    <Suspense fallback={<FallbackShell />}>
      <CallbackInner />
    </Suspense>
  );
}

function FallbackShell() {
  return (
    <Shell>
      <Spinner size={18} />
      <p className="text-sm muted">Completing sign-in…</p>
    </Shell>
  );
}

function CallbackInner() {
  const params = useSearchParams();
  const router = useRouter();
  const [failure, setFailure] = useState<AuthFailure | null>(null);
  const handled = useRef(false);

  useEffect(() => {
    // React 18/19 runs effects twice in dev (StrictMode) — never redeem twice.
    if (handled.current) return;
    handled.current = true;

    let cancelled = false;
    const finish = (target: string) => {
      if (cancelled) return;
      router.replace(target);
      router.refresh();
    };

    (async () => {
      const code = params.get("code");
      const tokenHash = params.get("token_hash");
      const type = params.get("type");
      const nextParam = params.get("next") ?? "/dashboard";
      const next = nextParam.startsWith("/") ? nextParam : "/dashboard";

      // Supabase reports OAuth failures in the query string on some flows and in
      // the fragment on others; missing the fragment left the page spinning.
      const reported = readAuthError(new URL(window.location.href));
      if (reported) {
        setFailure(describeAuthFailure(reported));
        return;
      }

      const sb = supabaseBrowser();
      try {
        if (code) {
          const { error: exchangeError } = await sb.auth.exchangeCodeForSession(code);
          if (exchangeError) {
            // Already redeemed elsewhere (link opened twice / another tab finished it).
            // A live session means the sign-in did succeed — carry on.
            const { data: existing } = await sb.auth.getSession();
            if (!existing.session) throw exchangeError;
          }
        } else if (tokenHash && type) {
          const { error: otpError } = await sb.auth.verifyOtp({
            token_hash: tokenHash,
            type: type as "email" | "magiclink" | "signup" | "recovery",
          });
          if (otpError) {
            const { data: existing } = await sb.auth.getSession();
            if (!existing.session) throw otpError;
          }
        } else {
          const { data } = await sb.auth.getSession();
          if (!data.session) {
            setFailure({
              title: "Nothing to complete",
              message:
                "This page was opened without a sign-in token. Start again from the sign-in page — or, if a tab already finished the sign-in, go straight to the dashboard.",
            });
            return;
          }
        }

        finish(next);
      } catch (e) {
        if (!cancelled) {
          setFailure(
            describeAuthFailure({ message: e instanceof Error ? e.message : String(e ?? "") }),
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [params, router]);

  if (failure) {
    return (
      <Shell>
        <span className="grid h-10 w-10 place-items-center rounded-xl" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
          <Icon name="alert" size={20} />
        </span>
        <h1 className="text-lg font-bold">{failure.title}</h1>
        <p className="max-w-sm text-center text-sm muted">{failure.message}</p>
        {failure.detail ? (
          <p
            className="max-w-sm break-words rounded-lg px-2.5 py-1.5 text-left text-[11px] leading-snug"
            style={{ backgroundColor: "var(--surface-2)", color: "var(--muted)" }}
          >
            <code>{failure.detail}</code>
          </p>
        ) : null}
        <Link href="/login" className="btn btn-primary btn-sm">Try again</Link>
      </Shell>
    );
  }

  return (
    <Shell>
      <Spinner size={18} />
      <p className="text-sm muted">Completing sign-in…</p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <div className="card flex flex-col items-center gap-3 p-8 text-center">{children}</div>
    </div>
  );
}
