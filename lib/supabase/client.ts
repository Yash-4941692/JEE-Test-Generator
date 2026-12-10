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
        // /auth/callback performs the exchange exactly once, explicitly. With
        // detectSessionInUrl left on (the default), supabase-js exchanges the code
        // during client initialisation and the PKCE verifier is consumed before the
        // callback page can use it — which surfaces as
        // "PKCE code verifier not found in storage" even though the sign-in succeeded.
        flowType: "pkce",
        detectSessionInUrl: false,
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return client;
}
