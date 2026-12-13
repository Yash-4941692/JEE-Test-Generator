"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

let client: SupabaseClient | null = null;

export function supabaseBrowser(): SupabaseClient {
  if (!client) {
    client = createBrowserClient(url, anonKey, {
      auth: {
        // PKCE on every browser, but *no* automatic detection of `?code=` in the URL.
        // The exchange now happens in the `/auth/callback` route handler, on the
        // server, exactly once. Leaving detection on would have supabase-js redeem
        // the code during client initialisation and consume the verifier first —
        // which surfaces as "PKCE code verifier not found in storage" even though
        // the sign-in had succeeded.
        flowType: "pkce",
        detectSessionInUrl: false,
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return client;
}
