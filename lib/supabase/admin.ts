import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "./server";

/**
 * The service-role client.
 *
 * `questions` was public SELECT until now, which meant the answer to "can
 * someone take the whole bank?" was "yes, ask for it directly and skip the
 * site". The table is locked down instead, and the handful of server routes
 * that legitimately need to read it — selection, by-id hydration, the solution
 * writer, the admin tools — read it with this key.
 *
 * Server only. This key bypasses every row-level policy, so it must never be
 * imported from a component, a page, or anything else that ships to a browser.
 */
let cached: SupabaseClient | null = null;

export function createAdminClient(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not set on this deployment, so the question bank cannot be read.",
    );
  }
  if (!cached) {
    cached = createClient(SUPABASE_URL, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cached;
}

export function hasAdminKey(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}
