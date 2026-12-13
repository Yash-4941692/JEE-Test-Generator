import { providerConfigs, type ProviderConfig } from "./config";
import { ProviderError, callGemini, callOpenAiCompatible, type CallArgs } from "./call";
import type { JsonSchema } from "./schema";
import { validateAgainstSchema } from "./schema";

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

export interface GenerateArgs {
  /** The whole instruction, from the caller's prompt builder. */
  prompt: string;
  schema: JsonSchema;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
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

/** How long a provider sits out after a given kind of failure. */
export const COOLDOWNS = {
  quota: 60_000,
  transient: 15_000,
  auth: 600_000,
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
  state.failures += 1;
  state.lastError = reason.slice(0, 300);
  state.cooldownUntil = Math.max(state.cooldownUntil, Date.now() + ms);
}

function noteSuccess(id: string, model: string): void {
  const state = entry(id);
  state.failures = 0;
  state.cooldownUntil = 0;
  state.lastError = undefined;
  state.lastOkAt = Date.now();
  workingModel.set(id, model);
}

/** Test hook. Nothing in the app calls this. */
export function __resetAiState(): void {
  health.clear();
  workingModel.clear();
}

// ---------------------------------------------------------------------------
// Failure classification
// ---------------------------------------------------------------------------

export type FailureKind = "model" | "quota" | "transient" | "auth" | "malformed" | "unknown";

const text = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "");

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

  if (code === 401 || code === 403 || /\b401\b|\b403\b|invalid api key|unauthor|permission denied|forbidden/i.test(message)) {
    return "auth";
  }
  if (code === 429 || /429|RESOURCE_EXHAUSTED|rate limit|quota|too many requests/i.test(message)) {
    return "quota";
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
  if (/JSON|Unexpected token|missing "|expected a JSON object/i.test(message)) {
    return "malformed";
  }
  return "unknown";
}

// ---------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------

/**
 * Providers in the order they should be tried *now*: healthy first, then the
 * ones cooling down (soonest first). Pure, so it can be tested.
 */
export function orderProviders(
  configs: ProviderConfig[],
  now: number = Date.now(),
  getCooldown: (id: string) => number = (id) => health.get(id)?.cooldownUntil ?? 0,
): ProviderConfig[] {
  return [...configs].sort((a, b) => {
    const aReady = getCooldown(a.id) <= now ? 0 : 1;
    const bReady = getCooldown(b.id) <= now ? 0 : 1;
    if (aReady !== bReady) return aReady - bReady;
    if (aReady === 1) {
      const delta = getCooldown(a.id) - getCooldown(b.id);
      if (delta !== 0) return delta;
    }
    return configs.indexOf(a) - configs.indexOf(b);
  });
}

function modelsFor(config: ProviderConfig): string[] {
  const retired = health.get(config.id)?.retiredModels ?? new Set<string>();
  const remembered = workingModel.get(config.id);
  const preferred = remembered ? [remembered, ...config.models.filter((m) => m !== remembered)] : config.models;
  const alive = preferred.filter((model) => !retired.has(model));
  // If every model is retired, try them all again: the list may have been wrong,
  // and refusing to ask at all is worse than one wasted call.
  return alive.length ? alive : preferred;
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
  args: Required<GenerateArgs>,
): Promise<string> {
  const callArgs: CallArgs = {
    prompt: args.prompt,
    schema: args.schema,
    temperature: args.temperature,
    topP: args.topP,
    maxOutputTokens: args.maxOutputTokens,
  };
  return config.kind === "gemini"
    ? callGemini(config, model, callArgs)
    : callOpenAiCompatible(config, model, callArgs);
}

/**
 * Asks for one JSON object, walking providers until one answers something that
 * satisfies the contract.
 */
export async function generateJson<T>(args: GenerateArgs): Promise<GenerateResult<T>> {
  const configs = providerConfigs();
  if (!configs.length) {
    throw new AiConfigError(
      "No AI provider is configured. Set GEMINI_API_KEY, or any of GROQ_API_KEY / CEREBRAS_API_KEY / " +
        "OPENROUTER_API_KEY / MISTRAL_API_KEY / TOGETHER_API_KEY / DEEPSEEK_API_KEY in Vercel, then Redeploy.",
    );
  }

  const full: Required<GenerateArgs> = {
    prompt: args.prompt,
    schema: args.schema,
    temperature: args.temperature ?? 0.2,
    topP: args.topP ?? 0.95,
    maxOutputTokens: args.maxOutputTokens ?? 4096,
  };

  const attempts: string[] = [];
  let sawBusy = false;
  let lastError: unknown;

  for (const config of orderProviders(configs)) {
    for (const model of modelsFor(config)) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const raw = await askProvider(config, model, full);
          const data = parseJson(raw) as T;
          const problem = validateAgainstSchema(data, full.schema);
          if (problem) throw new ProviderError(`${config.label} answered out of contract: ${problem}`);

          noteSuccess(config.id, model);
          return { data, provider: config.id, providerLabel: config.label, model };
        } catch (error) {
          lastError = error;
          const kind = classifyFailure(error);
          const label = `${config.label} · ${model} · ${kind}`;
          if (!attempts.includes(label)) attempts.push(label);

          if (kind === "model") {
            entry(config.id).retiredModels.add(model);
            break; // next model, never this one again
          }
          if (kind === "auth") {
            cool(config.id, COOLDOWNS.auth, text(error));
            attempt = 2; // stop this provider entirely
            break;
          }
          if (kind === "quota") {
            cool(config.id, COOLDOWNS.quota, text(error));
            sawBusy = true;
            break; // next provider: the quota is per account, not per model
          }
          if (kind === "transient" || kind === "malformed") {
            cool(config.id, COOLDOWNS.transient, text(error));
            sawBusy = true;
            if (attempt === 0) {
              await new Promise((resolve) => setTimeout(resolve, 800));
              continue;
            }
            break; // next model
          }
          break; // unknown: next model, but do not poison the provider's health
        }
      }
    }
  }

  if (sawBusy) {
    throw new AiBusyError(
      "Every AI provider is busy or rate-limited right now. Tried: " +
        `${attempts.join("; ")}. Wait a minute and press the button again — the next attempt starts with a ` +
        "different provider. Adding another free key (GROQ_API_KEY, CEREBRAS_API_KEY, OPENROUTER_API_KEY…) " +
        "makes this much rarer.",
    );
  }

  const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : "";
  throw new Error(`No AI provider produced a usable answer. Tried: ${attempts.join("; ")}.${detail}`);
}

// ---------------------------------------------------------------------------
// What the admin panel shows
// ---------------------------------------------------------------------------

export interface ProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  cooling: boolean;
  cooldownSeconds: number;
  model: string | null;
  lastOkAt: number | null;
  lastError: string | null;
}

export function providerStatus(): { providers: ProviderStatus[]; order: string[] } {
  const configs = providerConfigs();
  const now = Date.now();
  const providers: ProviderStatus[] = configs.map((config) => {
    const state = health.get(config.id);
    const cooldownUntil = state?.cooldownUntil ?? 0;
    return {
      id: config.id,
      label: config.label,
      configured: true,
      cooling: cooldownUntil > now,
      cooldownSeconds: cooldownUntil > now ? Math.ceil((cooldownUntil - now) / 1000) : 0,
      model: workingModel.get(config.id) ?? config.models[0] ?? null,
      lastOkAt: state?.lastOkAt ?? null,
      lastError: state?.lastError ?? null,
    };
  });
  return { providers, order: orderProviders(configs).map((config) => config.id) };
}
