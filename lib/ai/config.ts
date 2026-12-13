/**
 * Which AI providers this deployment has, in the order they should be tried.
 *
 * One provider is a single point of failure: when Gemini answers 429 for ten
 * minutes, every student's "how" button dies with it. So the app is built
 * around a list, not a vendor. Any entry can be switched on by adding two
 * environment variables — `${ID}_API_KEY` and, optionally, `${ID}_MODEL` and
 * `${ID}_BASE_URL` — and the order is set by `AI_PROVIDER_ORDER`.
 *
 * Everything except Gemini speaks the OpenAI chat-completions shape, which is
 * what every free tier worth having exposes (Groq, Cerebras, OpenRouter,
 * Mistral, Together, DeepSeek, GitHub Models). That is why one adapter covers
 * six of them.
 *
 * Nothing here throws or reads a key value beyond checking it exists.
 */

export type ProviderKind = "gemini" | "openai";

export interface ProviderConfig {
  id: string;
  label: string;
  kind: ProviderKind;
  apiKey: string;
  baseUrl: string;
  /** Ordered model candidates; the first that works is remembered. */
  models: string[];
  /** Extra gateway headers (OpenRouter asks for a referer and a title). */
  headers?: Record<string, string>;
}

interface ProviderSpec {
  id: string;
  label: string;
  kind: ProviderKind;
  baseUrl: string;
  models: string[];
  /** Alternative env names accepted for the key, so existing setups keep working. */
  keyVars?: string[];
  headers?: Record<string, string>;
}

const SPECS: ProviderSpec[] = [
  {
    id: "groq",
    label: "Groq",
    kind: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    // Groq shut llama-3.3-70b-versatile and llama-3.1-8b-instant down for free
    // and developer keys on 16 August 2026 (they answer 404 now); the open
    // GPT-OSS models are the replacements Groq itself names.
    models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    kind: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    models: ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-flash-latest"],
    keyVars: ["GEMINI_API_KEY"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    // OpenRouter is a marketplace, so the *models* are the choice that matters,
    // not the company. The popular Chinese models (DeepSeek, Qwen, GLM, MiniMax)
    // are deliberately not in the default chain; add them with
    // OPENROUTER_MODEL="deepseek/…,qwen/…" if you ever want them.
    // `:free` ids are pulled or repriced every few weeks — Llama 3.3 70B, Gemma 3
    // and GPT-OSS all lost their free variants inside 2026 — so these are the
    // non-Chinese ones OpenRouter still served at the end of 2026, best first.
    // A dead id is only a wasted attempt: the router retires it for the instance
    // and moves on. `openrouter/free` exists and would never rot, but it picks a
    // free model at random, which can mean a Chinese host — not a default here.
    // Check https://openrouter.ai/models?max_price=0 when they stop answering.
    models: [
      "nvidia/nemotron-3.5-super-vl:free",
      "meta/muse-ember-1.1:free",
      "liquid/lfm-3-1.7b:free",
    ],
    headers: { "HTTP-Referer": "https://fuxjee.vercel.app", "X-Title": "Fux your JEE" },
  },
  {
    id: "cerebras",
    label: "Cerebras",
    kind: "openai",
    baseUrl: "https://api.cerebras.ai/v1",
    models: ["llama-3.3-70b", "llama3.1-8b"],
  },
  {
    id: "together",
    label: "Together AI",
    kind: "openai",
    baseUrl: "https://api.together.xyz/v1",
    models: ["meta-llama/Llama-3.3-70B-Instruct-Turbo-Free", "meta-llama/Llama-Vision-Free"],
  },
  {
    id: "mistral",
    label: "Mistral",
    kind: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    // Last, deliberately. Mistral's free mode stopped including API access in
    // November 2026 — a key works, every call answers 402 "billing_no_api_budget"
    // — so it is only reachable after every free provider has been tried, and
    // the shared health map then skips it for an hour at a time.
    models: ["mistral-medium-latest", "mistral-small-latest", "ministral-8b-latest"],
  },
  {
    id: "deepseek",
    // Chinese vendor (Hangzhou). Off by default and only ever switched on by the
    // owner's own key, but the label says so plainly wherever it appears.
    label: "DeepSeek (China)",
    kind: "openai",
    baseUrl: "https://api.deepseek.com",
    models: ["deepseek-chat"],
  },
  {
    id: "github",
    label: "GitHub Models",
    kind: "openai",
    baseUrl: "https://models.github.ai/inference",
    models: ["openai/gpt-4o-mini", "meta/Llama-3.3-70B-Instruct"],
    keyVars: ["GITHUB_MODELS_TOKEN"],
    headers: { Accept: "application/json" },
  },
];

/** Provider ids in the order they should be tried. */
export const DEFAULT_ORDER = SPECS.map((spec) => spec.id);

function readKey(id: string, keyVars: string[] | undefined, env: NodeJS.ProcessEnv): string {
  const names = [`${id.toUpperCase()}_API_KEY`, ...(keyVars ?? [])];
  for (const name of names) {
    const value = (env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

function readModels(id: string, fallback: string[], env: NodeJS.ProcessEnv): string[] {
  const raw = (env[`${id.toUpperCase()}_MODEL`] ?? "").trim();
  if (!raw) return fallback;
  const preferred = raw
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
  if (!preferred.length) return fallback;
  // `${ID}_MODEL` names the models to try *first*; it does not delete the rest.
  // Pinning one model used to replace the whole list, which quietly turned a
  // four-model provider into a single point of failure — exactly what this
  // module exists to avoid. Duplicates are dropped so the first pick stays first.
  return [...preferred, ...fallback.filter((model) => !preferred.includes(model))];
}

/**
 * Every provider that has a key, in configured order.
 *
 * `AI_PROVIDER_ORDER=groq,gemini` puts Groq first without deleting the Gemini
 * key; ids not mentioned keep their natural place after the named ones.
 */
export function providerConfigs(env: NodeJS.ProcessEnv = process.env): ProviderConfig[] {
  const configured: ProviderConfig[] = [];

  for (const spec of SPECS) {
    const apiKey = readKey(spec.id, spec.keyVars, env);
    if (!apiKey) continue;
    const baseUrl = (env[`${spec.id.toUpperCase()}_BASE_URL`] ?? "").trim() || spec.baseUrl;
    configured.push({
      id: spec.id,
      label: spec.label,
      kind: spec.kind,
      apiKey,
      baseUrl: baseUrl.replace(/\/$/, ""),
      models: readModels(spec.id, spec.models, env),
      ...(spec.headers ? { headers: spec.headers } : {}),
    });
  }

  const rawOrder = (env.AI_PROVIDER_ORDER ?? "")
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean);

  if (!rawOrder.length) return configured;

  const rank = (id: string): number => {
    const index = rawOrder.indexOf(id);
    return index === -1 ? rawOrder.length + DEFAULT_ORDER.indexOf(id) : index;
  };
  return [...configured].sort((a, b) => rank(a.id) - rank(b.id));
}

/** Every id the app knows how to talk to, configured or not — used by the status card. */
export function knownProviderIds(): string[] {
  return DEFAULT_ORDER;
}
