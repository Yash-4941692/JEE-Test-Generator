"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Icon } from "@/components/icons";
import { Spinner } from "@/components/ui";

/**
 * Completes Supabase sign-in in the browser (PKCE code exchange or email OTP).
 * Keeping this client-side means it works behind any proxy/CDN and needs no
 * server-to-Supabase round trip.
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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const code = params.get("code");
      const tokenHash = params.get("token_hash");
      const type = params.get("type");
      const nextParam = params.get("next") ?? "/dashboard";
      const next = nextParam.startsWith("/") ? nextParam : "/dashboard";
      const description =
        params.get("error_description") ?? params.get("error");

      if (description) {
        setError(decodeURIComponent(description.replace(/\+/g, " ")));
        return;
      }

      const sb = supabaseBrowser();
      try {
        if (code) {
          const { error: exchangeError } = await sb.auth.exchangeCodeForSession(code);
          if (exchangeError) throw exchangeError;
        } else if (tokenHash && type) {
          const { error: otpError } = await sb.auth.verifyOtp({
            token_hash: tokenHash,
            type: type as "email" | "magiclink" | "signup" | "recovery",
          });
          if (otpError) throw otpError;
        } else {
          const { data } = await sb.auth.getSession();
          if (!data.session) {
            setError("No sign-in token was found in the link. Please request a new one.");
            return;
          }
        }

        if (cancelled) return;
        router.replace(next);
        router.refresh();
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Sign-in could not be completed.");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [params, router]);

  if (error) {
    return (
      <Shell>
        <span className="grid h-10 w-10 place-items-center rounded-xl" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
          <Icon name="alert" size={20} />
        </span>
        <h1 className="text-lg font-bold">Sign-in failed</h1>
        <p className="max-w-sm text-center text-sm muted">{error}</p>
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
