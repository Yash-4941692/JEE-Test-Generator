/**
 * Restart-time estimation for rate-limited / cooling AI providers.
 *
 * Pure and runtime-agnostic (safe in Node and the browser) so both the API
 * routes and the admin dashboard agree on *when* to press Restart next instead
 * of guessing from a raw `cooldownSeconds` counter.
 */

export interface ProviderHealthSnapshot {
  id: string;
  label: string;
  supportsVision?: boolean;
  cooling: boolean;
  cooldownSeconds: number;
  coolingUntil?: number | null;
  lastOkAt: number | null;
  lastError: string | null;
  updatedAt?: number | null;
  strikes: number;
  demoted: boolean;
}

export interface ProviderRestartInfo {
  id: string;
  label: string;
  supportsVision: boolean;
  readyNow: boolean;
  needsAction: boolean;
  restartAt: number | null;
  reason: string | null;
}

export interface RestartSummary {
  readyNow: boolean;
  needsAction: boolean;
  /** Earliest timestamp (epoch ms) when at least one provider should answer again. */
  restartAt: number | null;
  providerId: string | null;
  providerLabel: string | null;
  reason: string | null;
  /** Vision-specific readiness (needed for diagram questions and diagram cleanup). */
  visionReadyNow: boolean;
  visionRestartAt: number | null;
  visionProviderLabel: string | null;
  visionReason: string | null;
  perProvider: ProviderRestartInfo[];
}

/**
 * Extracts a vendor-supplied wait duration from a 429 error string, e.g.
 * Groq's "Please try again in 5m58.128s" or Gemini's "Please retry in 34.12s".
 */
export function parseRetryDelayMs(message: string): number | null {
  if (!message) return null;
  const match = message.match(
    /(?:try\s+again|retry|wait)\s*(?:in|after)?\s*:?\s*(?:(\d+)\s*h(?:ours?|rs?)?\s*)?(?:(\d+)\s*m(?:in(?:utes?|s)?)?(?!s)\s*)?(?:(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?|s)?)?\b\s*)?(?:(\d+(?:\.\d+)?)\s*ms\b)?/i,
  );
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const mins = Number(match[2] ?? 0);
  const secs = Number(match[3] ?? 0);
  const ms = Number(match[4] ?? 0);
  if (!match[1] && !match[2] && !match[3] && !match[4]) return null;
  const total = ((hours * 60 + mins) * 60 + secs) * 1000 + ms;
  return Number.isFinite(total) && total > 0 ? Math.ceil(total) : null;
}

/** Next 00:00:00 UTC strictly after `fromMs`. */
export function nextUtcMidnight(fromMs: number): number {
  const d = new Date(fromMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

/** Next 00:00:00 in an IANA timezone (e.g. `America/Los_Angeles` for Gemini daily reset). */
export function nextMidnightInTimeZone(timeZone: string, fromMs: number): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const readParts = (ms: number) => {
    const parts = fmt.formatToParts(new Date(ms));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return {
      year: get("year"),
      month: get("month"),
      day: get("day"),
      hour: get("hour") === 24 ? 0 : get("hour"),
      minute: get("minute"),
      second: get("second"),
    };
  };

  const base = readParts(fromMs);
  const targetUtc = Date.UTC(base.year, base.month - 1, base.day + 1, 0, 0, 0, 0);
  let guess = targetUtc;
  for (let i = 0; i < 2; i += 1) {
    const observed = readParts(guess);
    const observedUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
      0,
    );
    const diff = targetUtc - observedUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function isQuotaError(message: string): boolean {
  return /\b429\b|RESOURCE_EXHAUSTED|rate limit|exceeded your current quota|\bquota\b|too many requests|free-models-per-day|\bTPD\b|\bRPD\b/i.test(
    message,
  );
}

function isAuthOrPolicyError(message: string): boolean {
  if (/data policy|free model publication|privacy settings|model blocked by guardrail/i.test(message)) {
    return true;
  }
  if (isQuotaError(message)) return false;
  if (/model agreement|submit the prompt\s*['‘"]?agree['’"]?/i.test(message)) return false;
  return /\b401\b|\b402\b|\b403\b|payment required|insufficient credit|no credits|billing_no_api_budget|invalid api key|unauthor|permission denied|forbidden/i.test(
    message,
  );
}

/**
 * Estimates when a single provider is next expected to answer requests.
 */
export function estimateProviderRestart(
  provider: ProviderHealthSnapshot,
  now: number = Date.now(),
): ProviderRestartInfo {
  const err = provider.lastError ?? "";
  const supportsVision = provider.supportsVision ?? true;
  const updatedAt = provider.updatedAt && provider.updatedAt > 0 ? provider.updatedAt : now;
  const errorActive = Boolean(err) && (!provider.lastOkAt || updatedAt >= provider.lastOkAt);

  const cooldownEnd =
    provider.coolingUntil && provider.coolingUntil > now
      ? provider.coolingUntil
      : provider.cooling && provider.cooldownSeconds > 0
        ? now + provider.cooldownSeconds * 1000
        : 0;

  if (errorActive && isAuthOrPolicyError(err)) {
    return {
      id: provider.id,
      label: provider.label,
      supportsVision,
      readyNow: false,
      needsAction: true,
      restartAt: null,
      reason: /402|billing|credit|payment/i.test(err)
        ? "Needs paid credits/subscription"
        : /data policy|free model publication|privacy/i.test(err)
          ? "Enable free-model privacy setting"
          : "Check API key permissions",
    };
  }

  if (errorActive && isQuotaError(err)) {
    const delayMs = parseRetryDelayMs(err);
    const explicitAt = delayMs ? updatedAt + delayMs : 0;

    // OpenRouter daily cap resets at 00:00 UTC; Cloudflare resets at 00:00 UTC.
    if (
      (provider.id === "openrouter" && /free-models-per-day|daily/i.test(err)) ||
      (provider.id === "cloudflare" && /neurons|00:00\s*utc|daily/i.test(err))
    ) {
      const resetAt = nextUtcMidnight(updatedAt);
      if (resetAt > now) {
        return {
          id: provider.id,
          label: provider.label,
          supportsVision,
          readyNow: false,
          needsAction: false,
          restartAt: Math.max(resetAt, cooldownEnd),
          reason: "Daily free limit resets at 00:00 UTC",
        };
      }
    }

    // Gemini daily quota resets at midnight Pacific Time unless it gave a short retry-in hint (< 1h).
    // Note: Gemini's generic "exceeded your current quota" string appears on RPM/TPM limits too, so a
    // single strike without "per day"/"RPD" uses `cooldownEnd` instead of locking UI to midnight PT.
    if (provider.id === "gemini" && (!delayMs || delayMs >= 3_600_000)) {
      const isDaily =
        /per\s*day|perday|\bdaily\b|\bRPD\b/i.test(err) ||
        (/exceeded your current quota/i.test(err) && provider.strikes >= 2) ||
        provider.strikes >= 5;
      if (isDaily) {
        const resetAt = nextMidnightInTimeZone("America/Los_Angeles", updatedAt);
        if (resetAt > now) {
          return {
            id: provider.id,
            label: provider.label,
            supportsVision,
            readyNow: false,
            needsAction: false,
            restartAt: Math.max(resetAt, cooldownEnd),
            reason: "Daily quota resets at midnight PT",
          };
        }
      }
    }

    // Explicit vendor retry window (e.g. Groq "Please try again in 5m58.128s").
    if (cooldownEnd > now) {
      const target = explicitAt > cooldownEnd ? explicitAt : cooldownEnd;
      return {
        id: provider.id,
        label: provider.label,
        supportsVision,
        readyNow: false,
        needsAction: false,
        restartAt: target,
        reason: explicitAt > now ? "Rate limit resets" : "Cooldown ends",
      };
    }

    if (explicitAt > now && (!/for model\b/i.test(err) || provider.strikes >= 2)) {
      return {
        id: provider.id,
        label: provider.label,
        supportsVision,
        readyNow: false,
        needsAction: false,
        restartAt: explicitAt,
        reason: "Rate limit resets",
      };
    }
  }

  if (cooldownEnd > now) {
    return {
      id: provider.id,
      label: provider.label,
      supportsVision,
      readyNow: false,
      needsAction: false,
      restartAt: cooldownEnd,
      reason: "Cooldown ends",
    };
  }

  return {
    id: provider.id,
    label: provider.label,
    supportsVision,
    readyNow: true,
    needsAction: false,
    restartAt: null,
    reason: null,
  };
}

/**
 * Summarizes across all configured providers whether the pipeline can run now
 * or the earliest timestamp when a restart is recommended.
 */
export function summarizeRestart(
  providers: ProviderHealthSnapshot[],
  now: number = Date.now(),
): RestartSummary {
  const perProvider = providers.map((p) => estimateProviderRestart(p, now));

  const pickBucket = (items: ProviderRestartInfo[]) => {
    const ready = items.find((p) => p.readyNow);
    if (ready) {
      return {
        readyNow: true,
        needsAction: false,
        restartAt: null,
        providerId: ready.id,
        providerLabel: ready.label,
        reason: null,
      };
    }
    const timed = items
      .filter((p): p is ProviderRestartInfo & { restartAt: number } => typeof p.restartAt === "number" && p.restartAt > now)
      .sort((a, b) => a.restartAt - b.restartAt);
    if (timed.length) {
      const earliest = timed[0];
      return {
        readyNow: false,
        needsAction: false,
        restartAt: earliest.restartAt,
        providerId: earliest.id,
        providerLabel: earliest.label,
        reason: earliest.reason,
      };
    }
    const action = items.find((p) => p.needsAction);
    return {
      readyNow: false,
      needsAction: Boolean(action),
      restartAt: null,
      providerId: action?.id ?? null,
      providerLabel: action?.label ?? null,
      reason: action?.reason ?? "No configured provider is ready",
    };
  };

  const overall = pickBucket(perProvider);
  const visionItems = perProvider.filter((p) => p.supportsVision);
  const vision = visionItems.length
    ? pickBucket(visionItems)
    : {
        readyNow: false,
        needsAction: true,
        restartAt: null,
        providerLabel: null,
        reason: "No vision-capable provider configured",
      };

  return {
    ...overall,
    visionReadyNow: vision.readyNow,
    visionRestartAt: vision.restartAt,
    visionProviderLabel: vision.providerLabel,
    visionReason: vision.reason,
    perProvider,
  };
}

/** Formats a restart timestamp in the user's local timezone (e.g. "5:10 PM" or "Tomorrow, 5:30 AM"). */
export function formatRestartClock(timestampMs: number, now: number = Date.now()): string {
  const target = new Date(timestampMs);
  const current = new Date(now);
  const timeStr = target.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(target) - startOfDay(current)) / 86_400_000);

  if (dayDiff === 0) return timeStr;
  if (dayDiff === 1) return `Tomorrow, ${timeStr}`;
  const dateStr = target.toLocaleDateString([], { day: "numeric", month: "short" });
  return `${dateStr}, ${timeStr}`;
}

/** Formats remaining wait until `timestampMs` (e.g. "5m 42s", "1h 12m", "now"). */
export function formatCountdown(timestampMs: number, now: number = Date.now()): string {
  const diffSec = Math.ceil((timestampMs - now) / 1000);
  if (diffSec <= 0) return "now";
  if (diffSec < 60) return `${diffSec}s`;
  const totalMin = Math.floor(diffSec / 60);
  const sec = diffSec % 60;
  if (totalMin < 60) return sec > 0 && totalMin < 10 ? `${totalMin}m ${sec}s` : `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}
