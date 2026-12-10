"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";

/** Client-side fallback redirect for signed-in users on the public landing page. */
export function RedirectIfSignedIn({ to = "/dashboard" }: { to?: string }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) router.replace(to);
  }, [user, loading, router, to]);

  return null;
}
