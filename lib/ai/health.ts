import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Provider health that survives the instance.
 *
 * The router's own map lives in memory, and Vercel hands out a fresh instance
 * whenever it likes — so a provider that refused the account five seconds ago
 * was being tried first again, and the owner saw the same error the previous run
 * had already reported. This reads and writes `ai_provider_health` so ordering
 * reflects what the four vendors are actually doing right now.
 *
 * Rules, in the order they matter:
 *
 *  1. Never throw. Health is a hint; a database that is down must not stop a
 *     solution being written.
 *  2. Never block the answer. Writes are fire-and-forget; reads are cached for a
 *     few seconds so a batch of twelve questions costs one query, not twelve.
 *  3. Never invent state. A row is written only when something actually
 *     happened — a success, or a failure with a cool-down.
 */

export interface SharedHealth {
  coolingUntil: number;
  lastOkAt: number;
  lastError: string | null;
  /** Consecutive failures. At DEMOTE_AFTER the router tries this one last. */
  strikes: number;
  /** When this row was last updated (epoch ms). */
  updatedAt: number;
}

const TTL_MS = 10_000;

let cache: { at: number; rows: Map<string, SharedHealth> } | null = null;
const pendingWrites = new Set<Promise<void>>();

const toMs = (value: unknown): number => {
  if (!value) return 0;
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? 0 : parsed;
};

function client() {
  try {
    return createAdminClient();
  } catch {
    return null;
  }
}

/** What the other instances know, at most a few seconds out of date unless `fresh` is set. */
export async function loadSharedHealth(options?: { fresh?: boolean }): Promise<Map<string, SharedHealth>> {
  if (!options?.fresh && cache && Date.now() - cache.at < TTL_MS) return cache.rows;

  const rows = new Map<string, SharedHealth>();
  const supabase = client();
  if (supabase) {
    try {
      const { data } = await supabase
        .from("ai_provider_health")
        .select("provider,cooling_until,last_ok_at,last_error,consecutive_failures,updated_at");
      for (const row of data ?? []) {
        rows.set(String(row.provider), {
          coolingUntil: toMs(row.cooling_until),
          lastOkAt: toMs(row.last_ok_at),
          lastError: row.last_error ? String(row.last_error).slice(0, 300) : null,
          strikes: Number(row.consecutive_failures ?? 0),
          updatedAt: toMs(row.updated_at),
        });
      }
    } catch {
      /* a hint that cannot be read is simply no hint */
    }
  }

  cache = { at: Date.now(), rows };
  return rows;
}

/**
 * Record what just happened to one provider.
 *
 * Tracked in `pendingWrites` so route handlers can flush before returning 503
 * (preventing Vercel from freezing the lambda before the upsert lands).
 */
export function rememberHealth(
  provider: string,
  patch: { coolingUntil?: number; lastOkAt?: number; lastError?: string | null; strikes?: number },
): Promise<void> {
  const nowIso = new Date().toISOString();
  const prev = cache?.rows.get(provider);
  const next: SharedHealth = {
    coolingUntil: patch.coolingUntil ?? prev?.coolingUntil ?? 0,
    lastOkAt: patch.lastOkAt ?? prev?.lastOkAt ?? 0,
    lastError: patch.lastError !== undefined ? patch.lastError : (prev?.lastError ?? null),
    strikes: patch.strikes ?? prev?.strikes ?? 0,
    updatedAt: Date.now(),
  };
  if (cache) {
    cache.rows.set(provider, next);
    cache.at = Date.now();
  }

  const supabase = client();
  if (!supabase) return Promise.resolve();

  const write = Promise.resolve(
    supabase
      .from("ai_provider_health")
      .upsert(
        {
          provider,
          cooling_until: next.coolingUntil > Date.now() ? new Date(next.coolingUntil).toISOString() : null,
          last_ok_at: next.lastOkAt ? new Date(next.lastOkAt).toISOString() : null,
          last_error: next.lastError ? next.lastError.slice(0, 300) : null,
          consecutive_failures: next.strikes,
          updated_at: nowIso,
        },
        { onConflict: "provider" },
      ),
  )
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      pendingWrites.delete(write);
    });

  pendingWrites.add(write);
  return write;
}

/** Waits for all queued `rememberHealth` upserts to reach Supabase. */
export async function flushHealthWrites(): Promise<void> {
  if (!pendingWrites.size) return;
  await Promise.allSettled([...pendingWrites]);
}

/** Test hook. Nothing in the app calls this. */
export function __resetSharedHealth(): void {
  cache = null;
  pendingWrites.clear();
}
