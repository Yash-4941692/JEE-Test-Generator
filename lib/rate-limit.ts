/**
 * A small sliding-window limiter for the routes that hand out questions.
 *
 * It lives in memory, so it is per warm instance rather than global — enough to
 * stop a script from pulling the bank in a loop from one place, without adding
 * a database table and a write on every request. Vercel keeps a few instances
 * warm; the honest reading is "a scraper gets a handful of pages a minute, not
 * thousands".
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function allowRequest(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    // Keep the map from growing without bound on a busy instance.
    if (buckets.size > 5_000) buckets.clear();
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }

  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/** Best effort: the first hop Vercel puts in front of the function. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || "unknown";
}

/**
 * What the limits are counted against.
 *
 * Counting by IP alone punishes a whole classroom: thirty students behind one
 * college address share a single hourly allowance and the last of them is
 * refused for something a classmate did. Signed-in readers are counted as
 * themselves; guests still fall back to their address, which is all we have.
 */
export function limitKey(request: Request, userId: string | null): string {
  return userId ? `user:${userId}` : `ip:${clientKey(request)}`;
}
