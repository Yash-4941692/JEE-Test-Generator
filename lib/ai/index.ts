import {
  discoverProviderModels,
  getCachedDiscoveredModels,
  hasDiscoveredVisionSupport,
} from "./arena";
import { providerConfigs, type ProviderConfig } from "./config";
import { flushHealthWrites, loadSharedHealth, rememberHealth, type SharedHealth } from "./health";
import { AiDeadlineError, ProviderError, callGemini, callOpenAiCompatible, type CallArgs } from "./call";
import { estimateProviderRestart, nextUtcMidnight, parseRetryDelayMs, summarizeRestart, type RestartSummary } from "./restart";
import type { JsonSchema } from "./schema";
import { validateAgainstSchema } from "./schema";

export { AiDeadlineError, flushHealthWrites };

/**
 * One door to every model.
 *
 * Callers ask for JSON against a schema and never learn which vendor answered —
 * except that the answer says which one did, so the UI and the logs can name it.
 *
 * The policy, in order:
 *  1. Try the configured providers in `AI_PROVIDER_ORDER` (Gemini first by
 *     default), preferring ones that are not cooling down.
 *  2. Inside a provider, walk its model list; a model that is retired for this
 *     key is never tried again in this process, a rate-limited one is remembered
 *     only as a hint.
 *  3. On quota (429) or a capacity error (5xx), stop spending time on that
 *     provider for a while and move to the next one immediately — the whole point
 *     of having several.
 *  4. Only if every provider fails do we throw, and then with a message that
 *     names every provider tried and what each said.
 *
 * The health map is per server instance and only a hint: a cool-down never
 * blocks a request, it just sends it to somebody else first.
 */

export type AiUsage = {
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
};

export interface GenerateArgs<T = unknown> {
  /** The whole instruction, from the caller's prompt builder. */
  prompt: string;
  schema: JsonSchema;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  /** Question diagrams (data URIs or URLs). When non-empty, only vision models are called. */
  images?: string[];
  /** Optional semantic/completeness check; returning a reason rejects the draft and moves to the next model/provider. */
  validate?: (data: T) => string | null;
  /** Optional epoch-ms deadline; when exhausted, throws AiDeadlineError instead of hanging until gateway 504. */
  deadlineAt?: number;
}

export function supportsVision(providerId: string, model: string): boolean {
  if (hasDiscoveredVisionSupport(providerId, model)) return true;
  if (providerId === "gemini") {
    // Google AI Studio rejects image inputs on Gemma 4 (`400 INVALID_ARGUMENT`),
    // while Gemini 3.x / 4.x models natively support images, PDFs, and diagrams.
    return !/^gemma-/i.test(model);
  }
  if (/\bgpt-oss\b/i.test(model)) return false;
  if (providerId === "requesty" && /nemotron-3-nano-omni/i.test(model)) return false;
  if (providerId === "pollinations" && /^(?:openai|gemini|mistral)$/i.test(model.trim())) return true;
  return /(-vl\b|vision|pixtral|gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|gpt-6|\bo1\b|\bo3\b|\bo4\b|chatgpt-|claude-|gemini|gemma-3|gemma-4|grok-2-vision|grok-3|grok-4|llama-4|scout|maverick|mistral-(?:large|medium)|mistral-small-3\.[12]|command-a-vision|nemotron.*omni|qwen.*vl|internvl|llava)/i.test(
    model,
  );
}

export interface GenerateResult<T> {
  data: T;
  /** Which provider answered — shown in admin, never to a student. */
  provider: string;
  providerLabel: string;
  model: string;
  usage?: AiUsage;
}

export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}

/** Every provider was reachable but busy, rate-limited, or out of capacity. */
export class AiBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiBusyError";
  }
}

/** Kept so older imports keep compiling; the meaning is unchanged. */
export class GeminiBusyError extends AiBusyError {}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

interface Health {
  cooldownUntil: number;
  failures: number;
  lastError?: string;
  lastOkAt?: number;
  lastProvider?: string;
  retiredModels: Set<string>;
}

const health = new Map<string, Health>();
const workingModel = new Map<string, string>();

/**
 * Ten errors in a row and a provider goes to the back of the queue.
 *
 * This is not the same as a cool-down: a cool-down is "it said 429, it is busy
 * right now". This is "it has failed ten times while its neighbours were
 * answering" — a wrong model id, a plan that will not serve, an account that is
 * throttled at a level we cannot see. It stays in the chain, because the others
 * may go down too, but it stops being tried first between Groq, Gemini and
 * OpenRouter. One success puts it straight back.
 */
export const DEMOTE_AFTER = 10;

/** How long a provider sits out after a given kind of failure. */
export const COOLDOWNS = {
  quota: 60_000,
  /** A per-day cap, which will not refill inside this run. */
  quotaDaily: 1_800_000,
  transient: 15_000,
  auth: 600_000,
  /** Account-level refusal (data policy, guardrail): only a human fixes it. */
  policy: 3_600_000,
  malformed: 5_000,
} as const;

function entry(id: string): Health {
  let current = health.get(id);
  if (!current) {
    current = { cooldownUntil: 0, failures: 0, retiredModels: new Set() };
    health.set(id, current);
  }
  return current;
}

function cool(id: string, ms: number, reason: string): void {
  const state = entry(id);
  state.lastError = reason.slice(0, 300);
  state.cooldownUntil = Math.max(state.cooldownUntil, Date.now() + ms);
  // Told to the other instances too: an account that has no API budget will still
  // have none on the next request, whichever lambda answers it.
  rememberHealth(id, { coolingUntil: state.cooldownUntil, lastError: state.lastError });
}

/**
 * The provider finished its whole model list without answering. Counted once per
 * provider attempt, not once per model, so a provider with three dead model ids
 * is one error, not three.
 */
function noteProviderFailure(id: string, reason: string): void {
  const state = entry(id);
  state.failures += 1;
  if (reason) state.lastError = reason.slice(0, 300);
  rememberHealth(id, { strikes: state.failures, lastError: state.lastError ?? null });
}

function noteSuccess(id: string, model: string, hasImages = false): Promise<void> {
  const state = entry(id);
  state.failures = 0;
  state.cooldownUntil = 0;
  state.lastError = undefined;
  state.lastOkAt = Date.now();
  workingModel.set(`${id}:${hasImages ? "vision" : "text"}`, model);
  return rememberHealth(id, { coolingUntil: 0, lastOkAt: state.lastOkAt, lastError: null, strikes: 0 });
}

/** Test hook. Nothing in the app calls this. */
export function __resetAiState(): void {
  health.clear();
  workingModel.clear();
}

// ---------------------------------------------------------------------------
// Failure classification
// ---------------------------------------------------------------------------

export type FailureKind =
  | "model"
  | "quota"
  | "transient"
  | "auth"
  /** Key is fine, the account is not allowed to use these models (OpenRouter
   *  data-policy opt-out, guardrail) — no amount of retrying fixes it. */
  | "policy"
  | "malformed"
  | "unknown";

const text = (error: unknown): string => {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  // Vendor SDKs and fetch wrappers do not always throw a real Error; reading
  // `.message` off a plain object is the difference between classifying a
  // refusal correctly and calling every one of them "unknown".
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error ?? "");
};

const status = (error: unknown): number | undefined => {
  const value = (error as { status?: unknown } | null)?.status;
  return typeof value === "number" ? value : undefined;
};

/**
 * "Try a different model, don't retry this one" — a retired id, a model this key
 * cannot use, or an answer that is not the JSON we asked for.
 */
export function classifyFailure(error: unknown): FailureKind {
  const code = status(error);
  const message = text(error);

  // An account-level refusal is not a dead model and not a busted key: retrying,
  // or retiring the model id, only hides the one sentence that says what to do.
  // OpenRouter answers 404 with "No endpoints found matching your data policy
  // (Free model publication)" until free-model publication is enabled.
  if (/data policy|free model publication|privacy settings|model blocked by guardrail/i.test(message)) {
    return "policy";
  }
  // 402 is a plan or balance problem: Mistral's free mode has no API access at
  // all since November 2026, and OpenRouter answers 402 with no credits. Check
  // 402 / explicit no-credit codes before 429, but NEVER let Gemini's 429
  // ("check your plan and billing details") fall into auth!
  if (code === 402 || /\b402\b|payment required|insufficient credit|no credits|billing_no_api_budget/i.test(message)) {
    return "auth";
  }
  if (code === 429 || /\b429\b|RESOURCE_EXHAUSTED|rate limit|exceeded your current quota|too many requests|\bquota\b/i.test(message)) {
    return "quota";
  }
  if (/model agreement|submit the prompt\s*['‘"]?agree['’"]?/i.test(message)) {
    return "model";
  }
  if (/organization_model_restricted|model_not_allowed|unsupported_model|invalid_model/i.test(message)) {
    return "model";
  }
  if (code === 401 || code === 403 || /\b401\b|\b403\b|invalid api key|unauthor|permission denied|forbidden/i.test(message)) {
    return "auth";
  }
  if (code === 404 || /404|not found|no longer available|does not exist|unsupported model|not supported/i.test(message)) {
    return "model";
  }
  if (code === 504 || /timeout|timed out|ETIMEDOUT|ECONNRESET|aborted/i.test(message)) {
    return "transient";
  }
  if (code === 500 || code === 502 || code === 503 || /50[0234]|overloaded|high demand|unavailable|internal/i.test(message)) {
    return "transient";
  }
  if (/JSON|Unexpected token|missing "|expected a JSON object|answered out of contract/i.test(message)) {
    return "malformed";
  }
  return "unknown";
}

/**
 * A per-day cap does not refill in sixty seconds. Gemini's free tier answers
 * "429 … quota exceeded … PerDay" and then keeps answering it until midnight
 * Pacific, so resting it for a minute only means every later question spends its
 * first attempt on a wall. A daily refusal is rested for half an hour instead,
 * which is long enough for a bulk run to get on with the providers that work.
 */
export function isDailyQuota(error: unknown): boolean {
  const message = text(error);
  return /per\s*day|perday|\bdaily\b|\bRPD\b|\bTPD\b|requests per day|tokens per day|quota_exceeded.*day/i.test(
    message,
  );
}

/** True when a 429 applies to the entire account rather than one model (so trying sibling models cannot help). */
export function isAccountWideQuota(error: unknown): boolean {
  const message = text(error);
  if (/free-models-per-day/i.test(message)) return true;
  if (/for model\b|\bmodel\s*:|generativelanguage\.googleapis\.com/i.test(message)) return false;
  const cleaned = message.replace(/(?:check\s+your\s+)?plan\s+and\s+billing\s+details/gi, "");
  return /account|organization|billing|insufficient_quota/i.test(cleaned);
}

function quotaCooldownMs(error: unknown, providerId?: string): number {
  const msg = text(error);
  const daily = isDailyQuota(error);
  const headerMs = (error as { retryAfterMs?: unknown } | null)?.retryAfterMs;
  const parsedMs = typeof headerMs === "number" && headerMs > 0 ? headerMs : parseRetryDelayMs(msg);

  // Explicit short retry window (e.g. Groq "Please try again in 3.937s" or Gemini "retry in 34s"):
  // honor it plus a 1s buffer instead of inflating a 4s burst limit to 60s.
  if (parsedMs && parsedMs > 0 && parsedMs < 3_600_000) {
    return Math.min(Math.max(parsedMs + 1000, 3_000), 600_000);
  }

  // Daily free caps that reset at 00:00 UTC (OpenRouter free-models-per-day, Cloudflare neurons).
  if (
    (providerId === "openrouter" && /free-models-per-day|daily/i.test(msg)) ||
    (providerId === "cloudflare" && /neurons|00:00\s*utc|daily/i.test(msg))
  ) {
    const untilMidnight = nextUtcMidnight(Date.now()) - Date.now();
    if (untilMidnight > 0) return Math.min(Math.max(untilMidnight, COOLDOWNS.quota), 24 * 3_600_000);
  }

  if (parsedMs && parsedMs > 0) {
    const cap = daily ? 4 * 3_600_000 : 600_000;
    return Math.min(Math.max(parsedMs, COOLDOWNS.quota), cap);
  }

  // Gemini "exceeded your current quota" without a short retry delay is daily too.
  if (daily || /exceeded your current quota/i.test(msg)) {
    return COOLDOWNS.quotaDaily;
  }
  return COOLDOWNS.quota;
}

// ---------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------

/**
 * Providers in the order they should be tried *now*, driven by live results.
 *
 * Five tiers, so whichever vendor is actually answering right now leads:
 *
 *  0. **Giving results.** `strikes === 0` and has answered (`lastOkAt > 0`),
 *     ordered by most recent success first (`lastOkAt` descending).
 *  1. **Fresh / untried.** `strikes === 0` with no recorded success yet —
 *     tried before providers that recently failed.
 *  2. **Had recent errors.** `1 <= strikes < DEMOTE_AFTER`, ordered by fewest
 *     strikes first, then most recent success.
 *  3. **Demoted.** `strikes >= DEMOTE_AFTER`, ordered by fewest strikes first.
 *  4. **Resting.** Cooling down (`cooldownUntil > now`); soonest to recover first.
 *
 * Pure, so it can be tested.
 */
export function orderProviders(
  configs: ProviderConfig[],
  now: number = Date.now(),
  getCooldown: (id: string) => number = (id) => health.get(id)?.cooldownUntil ?? 0,
  getLastOk: (id: string) => number = (id) => health.get(id)?.lastOkAt ?? 0,
  getStrikes: (id: string) => number = (id) => health.get(id)?.failures ?? 0,
): ProviderConfig[] {
  const tier = (id: string): number => {
    if (getCooldown(id) > now) return 4;
    const strikes = getStrikes(id);
    if (strikes >= DEMOTE_AFTER) return 3;
    if (strikes > 0) return 2;
    return getLastOk(id) > 0 ? 0 : 1;
  };

  return [...configs].sort((a, b) => {
    const tierA = tier(a.id);
    const tierB = tier(b.id);
    if (tierA !== tierB) return tierA - tierB;

    if (tierA === 4) {
      const delta = getCooldown(a.id) - getCooldown(b.id);
      if (delta !== 0) return delta;
    } else if (tierA === 2 || tierA === 3) {
      const strikes = getStrikes(a.id) - getStrikes(b.id);
      if (strikes !== 0) return strikes;
      const recency = getLastOk(b.id) - getLastOk(a.id);
      if (recency !== 0) return recency;
    } else if (tierA === 0) {
      const recency = getLastOk(b.id) - getLastOk(a.id);
      if (recency !== 0) return recency;
    }
    return configs.indexOf(a) - configs.indexOf(b);
  });
}

function modelsFor(config: ProviderConfig, hasImages = false, overrideModels?: string[]): string[] {
  const retired = health.get(config.id)?.retiredModels ?? new Set<string>();
  const baseModels = overrideModels?.length ? overrideModels : config.models;
  const remembered = workingModel.get(`${config.id}:${hasImages ? "vision" : "text"}`);
  const preferred = remembered ? [remembered, ...baseModels.filter((m) => m !== remembered)] : baseModels;
  const alive = preferred.filter((model) => !retired.has(model));
  // If every model is retired, try them all again: the list may have been wrong,
  // and refusing to ask at all is worse than one wasted call.
  return alive.length ? alive : preferred;
}

function isAccountLevelAuthError(message: string): boolean {
  return /invalid api key|invalid_or_inactive_api_key|missing_or_invalid_bearer_token|unauthor|billing_no_api_budget|paid_credits_required|out_of_credits|insufficient_credits|organization_denied|organization_client_restricted/i.test(
    message,
  );
}

// ---------------------------------------------------------------------------
// The call
// ---------------------------------------------------------------------------

function parseJson(textIn: string): unknown {
  const trimmed = textIn.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  const candidate = start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed;
  return JSON.parse(candidate);
}

async function askProvider(
  config: ProviderConfig,
  model: string,
  args: Required<Omit<GenerateArgs, "images" | "validate" | "deadlineAt">> & {
    images: string[];
    deadlineAt?: number;
  },
): Promise<string> {
  const callArgs: CallArgs = {
    prompt: args.prompt,
    schema: args.schema,
    temperature: args.temperature,
    topP: args.topP,
    maxOutputTokens: args.maxOutputTokens,
    images: args.images,
    deadlineAt: args.deadlineAt,
  };
  return config.kind === "gemini"
    ? callGemini(config, model, callArgs)
    : callOpenAiCompatible(config, model, callArgs);
}

/**
 * Asks for one JSON object, walking providers until one answers something that
 * satisfies the contract.
 */
export async function generateJson<T>(args: GenerateArgs<T>): Promise<GenerateResult<T>> {
  const configs = providerConfigs();
  if (!configs.length) {
    throw new AiConfigError(
      "No AI provider is configured. Set GEMINI_API_KEY, or any of GROQ_API_KEY / CEREBRAS_API_KEY / " +
        "OPENROUTER_API_KEY / MISTRAL_API_KEY / TOGETHER_API_KEY / DEEPSEEK_API_KEY in Vercel, then Redeploy.",
    );
  }

  const budgetRemaining = () => (args.deadlineAt !== undefined ? args.deadlineAt - Date.now() : Infinity);
  const ensureBudget = async () => {
    if (budgetRemaining() < 1_500) {
      await flushHealthWrites();
      throw new AiDeadlineError();
    }
  };
  await ensureBudget();

  const images = (args.images ?? []).filter((img) => typeof img === "string" && img.trim().length > 0).slice(0, 4);
  const full = {
    prompt: args.prompt,
    schema: args.schema,
    temperature: args.temperature ?? 0.2,
    topP: args.topP ?? 0.95,
    maxOutputTokens: args.maxOutputTokens ?? 4096,
    images,
    deadlineAt: args.deadlineAt,
  };

  const attempts: string[] = [];
  let sawBusy = false;
  let sawPolicy = false;
  let sawVisionProvider = false;
  let sleptShortCooldown = false;
  let lastError: unknown;

  // What the other instances learned, cached for a few seconds. Reading it costs
  // one small query per batch instead of one per question.
  let shared = new Map<string, SharedHealth>();
  try {
    shared = await loadSharedHealth();
  } catch {
    /* a hint that cannot be read is no hint */
  }
  const localIsNewer = (id: string) => {
    const localOk = health.get(id)?.lastOkAt ?? 0;
    const sharedUpd = shared.get(id)?.updatedAt ?? 0;
    return localOk > 0 && localOk >= sharedUpd;
  };
  const sharedCooldown = (id: string) => (localIsNewer(id) ? 0 : (shared.get(id)?.coolingUntil ?? 0));
  const sharedLastOk = (id: string) => shared.get(id)?.lastOkAt ?? 0;
  const sharedStrikes = (id: string) => (localIsNewer(id) ? 0 : (shared.get(id)?.strikes ?? 0));
  const effectiveCooldown = (id: string) => Math.max(health.get(id)?.cooldownUntil ?? 0, sharedCooldown(id));

  const ordered = orderProviders(
    configs,
    Date.now(),
    effectiveCooldown,
    (id) => Math.max(health.get(id)?.lastOkAt ?? 0, sharedLastOk(id)),
    (id) => Math.max(health.get(id)?.failures ?? 0, sharedStrikes(id)),
  );

  for (let providerIdx = 0; providerIdx < ordered.length; providerIdx += 1) {
    const config = ordered[providerIdx];
    await ensureBudget();
    const hasImages = images.length > 0;
    const discovered = await discoverProviderModels(config);
    const candidateModels = modelsFor(config, hasImages, discovered).filter(
      (model) => !hasImages || supportsVision(config.id, model),
    );
    // Text-only providers (such as Groq's GPT-OSS) cannot see question
    // diagrams; skip them cleanly without adding failure strikes.
    if (!candidateModels.length) continue;
    sawVisionProvider = true;

    const nowMs = Date.now();
    const waitUntil = effectiveCooldown(config.id);
    if (waitUntil > nowMs) {
      const waitMs = waitUntil - nowMs;
      if (waitMs <= 6_000 && !sleptShortCooldown && budgetRemaining() > waitMs + 4_000) {
        sleptShortCooldown = true;
        await new Promise((resolve) => setTimeout(resolve, waitMs + 250));
        const local = health.get(config.id);
        if (local && local.cooldownUntil <= Date.now()) local.cooldownUntil = 0;
      } else {
        const knownErr = health.get(config.id)?.lastError ?? shared.get(config.id)?.lastError ?? "";
        const reasonKind = classifyFailure(knownErr);
        if (reasonKind === "policy") sawPolicy = true;
        else sawBusy = true;
        if (!lastError && knownErr) lastError = new Error(knownErr);
        const label = `${config.label} · resting (${Math.ceil(waitMs / 1000)}s)`;
        if (!attempts.includes(label)) attempts.push(label);
        continue;
      }
    }

    const readyAfterCount = ordered.slice(providerIdx + 1).filter((next) => {
      if (effectiveCooldown(next.id) > Date.now()) return false;
      if (!hasImages) return true;
      const nextCached = getCachedDiscoveredModels(next) ?? next.models;
      return nextCached.some((m) => supportsVision(next.id, m));
    }).length;
    const hasOtherReadyProviders = readyAfterCount > 0;
    const providerDeadlineAt =
      args.deadlineAt !== undefined && hasOtherReadyProviders
        ? Math.min(
            args.deadlineAt,
            Date.now() + Math.max(20_000, Math.floor(budgetRemaining() / Math.min(readyAfterCount + 1, 2.5))),
          )
        : args.deadlineAt;
    const modelsToTry = hasOtherReadyProviders ? candidateModels.slice(0, 4) : candidateModels;

    let answered = false;
    let stopProvider = false;
    let quotaError: unknown = null;
    let authError: unknown = null;
    let timeoutsOnProvider = 0;
    let timedOutViaBudget = false;
    const modelQuotaWaits: number[] = [];
    for (const model of modelsToTry) {
      if (stopProvider) break;
      await ensureBudget();
      if (providerDeadlineAt !== undefined && providerDeadlineAt - Date.now() < 4_000 && hasOtherReadyProviders) {
        timedOutViaBudget = true;
        sawBusy = true;
        cool(config.id, COOLDOWNS.transient, "Provider budget exhausted; falling back");
        break;
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await ensureBudget();
        try {
          const raw = await askProvider(config, model, { ...full, deadlineAt: providerDeadlineAt });
          const data = parseJson(raw) as T;
          const problem = validateAgainstSchema(data, full.schema);
          if (problem) throw new ProviderError(`${config.label} answered out of contract: ${problem}`);
          const customProblem = args.validate?.(data);
          if (customProblem) throw new ProviderError(`${config.label} answered out of contract: ${customProblem}`);

          await noteSuccess(config.id, model, hasImages);
          answered = true;
          return { data, provider: config.id, providerLabel: config.label, model };
        } catch (error) {
          if (error instanceof AiDeadlineError) {
            cool(config.id, COOLDOWNS.transient, "Timed out before answering");
            if (hasOtherReadyProviders && budgetRemaining() >= 4_000) {
              sawBusy = true;
              timedOutViaBudget = true;
              lastError = error;
              const label = `${config.label} · ${model} · timeout`;
              if (!attempts.includes(label)) attempts.push(label);
              stopProvider = true;
              break;
            }
            noteProviderFailure(config.id, "Timed out before answering");
            await flushHealthWrites();
            throw error;
          }
          lastError = error;
          const kind = classifyFailure(error);
          const label = `${config.label} · ${model} · ${kind}`;
          if (!attempts.includes(label)) attempts.push(label);

          if (kind === "model") {
            entry(config.id).retiredModels.add(model);
            break; // next model, never this one again
          }
          if (kind === "auth") {
            authError = error;
            const accountAuth = isAccountLevelAuthError(text(error)) || candidateModels.length <= 1;
            if (accountAuth) {
              cool(config.id, COOLDOWNS.auth, text(error));
              stopProvider = true;
            } else {
              entry(config.id).retiredModels.add(model);
            }
            break;
          }
          if (kind === "policy") {
            cool(config.id, COOLDOWNS.policy, text(error));
            sawPolicy = true;
            stopProvider = true;
            break; // every model on this account is refused the same way
          }
          if (kind === "quota") {
            sawBusy = true;
            quotaError = error;
            const waitMs = quotaCooldownMs(error, config.id);
            modelQuotaWaits.push(waitMs);
            if (isAccountWideQuota(error)) {
              cool(config.id, waitMs, text(error));
              stopProvider = true;
            }
            break; // try next model on per-model limits (e.g. gpt-oss-120b → gpt-oss-20b, or gemini-3.5-flash → flash-lite)
          }
          if (kind === "transient") {
            const isModelTimeout = error instanceof ProviderError && error.status === 504;
            if (isModelTimeout) {
              timeoutsOnProvider += 1;
              if (timeoutsOnProvider >= 2 || (hasOtherReadyProviders && providerDeadlineAt !== undefined && providerDeadlineAt - Date.now() < 8_000)) {
                cool(config.id, COOLDOWNS.transient, text(error));
                stopProvider = true;
              }
            } else if (!quotaError) {
              cool(config.id, COOLDOWNS.transient, text(error));
            }
            sawBusy = true;
            if (!isModelTimeout && attempt === 0 && budgetRemaining() > 3_000) {
              await new Promise((resolve) => setTimeout(resolve, 800));
              continue;
            }
            break; // next model (do not burn budget retrying a hung model)
          }
          if (kind === "malformed") {
            // Do not cool the whole provider or overwrite an earlier 429 quota error
            // when one model emits malformed JSON — just retry once or try next model.
            if (attempt === 0 && budgetRemaining() > 3_000) {
              await new Promise((resolve) => setTimeout(resolve, 400));
              continue;
            }
            break;
          }
          break; // unknown: next model, but do not poison the provider's health
        }
      }
    }
    if (!answered && modelQuotaWaits.length && quotaError && !stopProvider) {
      cool(config.id, Math.min(...modelQuotaWaits), text(quotaError));
    } else if (!answered && authError && !stopProvider && !quotaError) {
      cool(config.id, COOLDOWNS.auth, text(authError));
    }
    // Reached only when every model on this provider failed. One strike for the
    // provider, not one per model, and ten of them demote it behind the others.
    const recordedError = quotaError ?? authError ?? lastError ?? (timedOutViaBudget ? new Error("Provider timed out") : null);
    if (!answered && recordedError) noteProviderFailure(config.id, text(recordedError));
  }

  await flushHealthWrites();

  if (images.length && !sawVisionProvider) {
    throw new AiConfigError(
      "No vision-capable AI provider is configured to inspect question diagrams (configure GEMINI_API_KEY or a vision model).",
    );
  }

  // The provider's own sentence is the only thing that says *what to do*, so it
  // travels with the error into `solution_jobs.note` instead of being swallowed.
  const said = lastError instanceof Error ? lastError.message : "";
  const detail = said ? ` Last one said: ${said.slice(0, 400)}` : "";

  if (sawPolicy) {
    throw new AiConfigError(
      "A provider refused the account, not the key. Tried: " +
        `${attempts.join("; ")}.${detail} OpenRouter's free models answer 404 until ` +
        "\"Enable free endpoints that may publish prompts\" is switched on at " +
        "openrouter.ai/settings/privacy — that is a checkbox, not a code change.",
    );
  }

  if (sawBusy) {
    const scope = images.length
      ? "Every vision-capable AI provider is busy or rate-limited for diagram questions right now."
      : "Every AI provider is busy or rate-limited right now.";
    throw new AiBusyError(
      `${scope} Tried: ` +
        `${attempts.join("; ")}.${detail} Wait a minute and press the button again — the next attempt ` +
        "starts with a different provider. Adding another free key (GROQ_API_KEY, OPENROUTER_API_KEY…) " +
        "makes this much rarer.",
    );
  }

  throw new Error(`No AI provider produced a usable answer. Tried: ${attempts.join("; ")}.${detail}`);
}

// ---------------------------------------------------------------------------
// What the admin panel shows
// ---------------------------------------------------------------------------

export interface ProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  supportsVision: boolean;
  cooling: boolean;
  cooldownSeconds: number;
  coolingUntil: number | null;
  model: string | null;
  lastOkAt: number | null;
  lastError: string | null;
  updatedAt: number | null;
  /** Consecutive failures; at DEMOTE_AFTER the provider goes behind the others. */
  strikes: number;
  demoted: boolean;
  restartAt?: number | null;
  restartReason?: string | null;
  needsAction?: boolean;
}

export function providerStatus(): { providers: ProviderStatus[]; order: string[] } {
  const configs = providerConfigs();
  const now = Date.now();
  const providers: ProviderStatus[] = configs.map((config) => {
    const state = health.get(config.id);
    const cooldownUntil = state?.cooldownUntil ?? 0;
    const cooling = cooldownUntil > now;
    const activeModels = getCachedDiscoveredModels(config) ?? config.models;
    return {
      id: config.id,
      label: config.label,
      configured: true,
      supportsVision: activeModels.some((model) => supportsVision(config.id, model)),
      cooling,
      cooldownSeconds: cooling ? Math.ceil((cooldownUntil - now) / 1000) : 0,
      coolingUntil: cooling ? cooldownUntil : null,
      model:
        workingModel.get(`${config.id}:text`) ??
        workingModel.get(`${config.id}:vision`) ??
        activeModels[0] ??
        null,
      lastOkAt: state?.lastOkAt ?? null,
      lastError: state?.lastError ?? null,
      updatedAt: null,
      strikes: state?.failures ?? 0,
      demoted: (state?.failures ?? 0) >= DEMOTE_AFTER,
    };
  });
  return { providers, order: orderProviders(configs).map((config) => config.id) };
}

/**
 * Combines in-memory instance health with the shared Supabase table and computes
 * an honest restart time when all configured providers are waiting on limits.
 */
export async function getAiHealthSummary(options?: { fresh?: boolean }): Promise<{
  providers: ProviderStatus[];
  order: string[];
  restart: RestartSummary;
}> {
  await flushHealthWrites();
  const configs = providerConfigs();
  await Promise.all(
    configs.map((config) =>
      getCachedDiscoveredModels(config) ? Promise.resolve() : discoverProviderModels(config),
    ),
  );
  const { providers: memoryProviders } = providerStatus();
  const shared = await loadSharedHealth({ fresh: options?.fresh ?? true });
  const now = Date.now();
  const merged = memoryProviders.map((provider) => {
    const known = shared.get(provider.id);
    if (!known) return provider;
    // If this instance just recorded a fresh success newer than the shared
    // snapshot, keep the clean post-success state instead of stale strikes.
    const localSuccessNewer = Boolean(provider.lastOkAt && provider.lastOkAt >= known.updatedAt);
    if (localSuccessNewer) return provider;
    const coolingUntil = Math.max(provider.coolingUntil ?? 0, known.coolingUntil);
    const cooling = coolingUntil > now;
    const strikes = Math.max(provider.strikes, known.strikes);
    const rawError = provider.lastError ?? known.lastError;
    const mergedRow: ProviderStatus = {
      ...provider,
      cooling,
      cooldownSeconds: cooling ? Math.ceil((coolingUntil - now) / 1000) : 0,
      coolingUntil: cooling ? coolingUntil : null,
      lastError: rawError,
      lastOkAt: provider.lastOkAt ?? (known.lastOkAt || null),
      updatedAt: known.updatedAt || null,
      strikes,
      demoted: strikes >= DEMOTE_AFTER,
    };
    // Clear expired transient/rate-limit errors once the cooldown ended and strikes are 0
    // so healthy providers don't display stale "429 Rate limit reached" messages.
    if (!cooling && strikes === 0 && rawError) {
      const check = estimateProviderRestart(mergedRow, now);
      if (check.readyNow) mergedRow.lastError = null;
    }
    return mergedRow;
  });

  const byConfigId = new Map(merged.map((item) => [item.id, item]));
  const orderedConfigs = orderProviders(
    configs,
    now,
    (id) => byConfigId.get(id)?.coolingUntil ?? 0,
    (id) => byConfigId.get(id)?.lastOkAt ?? 0,
    (id) => byConfigId.get(id)?.strikes ?? 0,
  );
  const order = orderedConfigs.map((config) => config.id);

  const restart = summarizeRestart(merged, now);
  const byId = new Map(restart.perProvider.map((item) => [item.id, item]));
  const providers = orderedConfigs.map((config) => {
    const provider = byConfigId.get(config.id)!;
    const info = byId.get(provider.id);
    return {
      ...provider,
      restartAt: info?.restartAt ?? null,
      restartReason: info?.reason ?? null,
      needsAction: info?.needsAction ?? false,
    };
  });
  return { providers, order, restart };
}

// ---------------------------------------------------------------------------
// The probe
// ---------------------------------------------------------------------------

export interface ProbeResult {
  id: string;
  label: string;
  model: string;
  ok: boolean;
  /** The vendor's own words when it refused, trimmed to something readable. */
  error?: string;
}

/**
 * Ask every configured provider the smallest possible question and report what
 * each one said.
 *
 * Updates live health so a working key immediately clears stale strikes and
 * moves to the front of the result-driven order.
 */
export async function probeProviders(): Promise<ProbeResult[]> {
  const schema: JsonSchema = {
    type: "object",
    properties: { ok: { type: "boolean" } },
    required: ["ok"],
  } as unknown as JsonSchema;

  const args = {
    prompt:
      'Reply with exactly this JSON and nothing else: {"ok":true}. ' +
      "This is a connectivity check for a study app; no other output is wanted.",
    schema,
    temperature: 0,
    topP: 1,
    maxOutputTokens: 512,
    images: [] as string[],
  };

  const results = await Promise.all(
    providerConfigs().map(async (config): Promise<ProbeResult> => {
      const discovered = await discoverProviderModels(config, { force: true });
      const models = modelsFor(config, false, discovered);
      if (!models.length) {
        return { id: config.id, label: config.label, model: "", ok: false, error: "No model configured." };
      }
      const errors: string[] = [];
      const quotaWaits: number[] = [];
      let stopCooldown = false;
      for (const model of models) {
        try {
          await askProvider(config, model, args);
          await noteSuccess(config.id, model);
          return { id: config.id, label: config.label, model, ok: true };
        } catch (error) {
          const kind = classifyFailure(error);
          if (kind === "model") entry(config.id).retiredModels.add(model);
          const message = error instanceof Error ? error.message : String(error);
          errors.push(`${model}: ${kind}: ${message.replace(/\s+/g, " ").slice(0, 180)}`);
          if (kind === "quota") quotaWaits.push(quotaCooldownMs(error, config.id));
          if (
            (kind === "auth" && (isAccountLevelAuthError(message) || models.length <= 1)) ||
            kind === "policy" ||
            (kind === "quota" && isAccountWideQuota(error))
          ) {
            if (kind === "quota") cool(config.id, quotaCooldownMs(error, config.id), message);
            else if (kind === "policy") cool(config.id, COOLDOWNS.policy, message);
            else cool(config.id, COOLDOWNS.auth, message);
            stopCooldown = true;
            break;
          }
        }
      }
      const summary = errors.join(" | ").slice(0, 300);
      if (!stopCooldown && quotaWaits.length) {
        cool(config.id, Math.min(...quotaWaits), summary);
      }
      noteProviderFailure(config.id, summary);
      return {
        id: config.id,
        label: config.label,
        model: models[0],
        ok: false,
        error: summary,
      };
    }),
  );
  await flushHealthWrites();
  return results;
}
