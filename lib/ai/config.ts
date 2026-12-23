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
  /** `{ENV_VAR}` is substituted from the environment (Cloudflare needs its account id). */
  baseUrl: string;
  models: string[];
  /** Alternative env names accepted for the key, so existing setups keep working. */
  keyVars?: string[];
  headers?: Record<string, string>;
  /** True when the provider also works without an API key if `<ID>_ENABLED=1` is set. */
  allowAnonymous?: boolean;
  /**
   * Kept out of the chain even when a key is present, because its free tier is
   * gone or gone-quietly: Cerebras is a one-off trial with a card, Mistral wants a
   * subscription before it answers at all. `${ID}_ENABLED=1` (or naming it in
   * AI_PROVIDER_ORDER) puts it back.
   */
  sidelined?: string;
}

const SPECS: ProviderSpec[] = [
  {
    id: "arena",
    label: "Arena API",
    kind: "openai",
    baseUrl: "https://api.arena.ai/v1",
    // Live non-Chinese models are discovered automatically from GET /v1/models
    // (`lib/ai/arena.ts`), filtering out Chinese vendors and `arena-auto`.
    // This list is the fallback when /v1/models cannot be reached yet.
    models: [
      "claude-opus-5-5",
      "claude-fable-5-2",
      "claude-fable-5-1",
      "gpt-6.3-astra",
      "gpt-6.2-astra",
      "gpt-6.2-sol",
      "gemini-4-neon",
      "gemini-4-hydrogen",
      "gemini-4-carbon",
    ],
  },
  {
    id: "groq",
    label: "Groq",
    kind: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    // Groq shut llama-3.3-70b-versatile, llama-3.1-8b-instant, and Meta Llama
    // 4 models down for free/developer keys in 2026 (they answer 404 now);
    // the open GPT-OSS models are the replacements Groq serves for text.
    models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    kind: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    // Each active free-tier model carries its own RPM/RPD quota bucket. All
    // Gemini Flash/Hydrogen models handle diagrams; Gemma 4 is text-only on
    // Google AI Studio (14,400 RPD) and excluded from Gemini vision calls. Put
    // Gemma 4 ahead of Flash Lite on text questions so stronger 31B/26B models
    // run before lightweight Flash Lite fallback.
    models: [
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-4-hydrogen",
      "gemini-flash-latest",
      "gemma-4-31b-it",
      "gemma-4-26b-a4b-it",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
    ],
    keyVars: ["GEMINI_API_KEY"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    // OpenRouter is a marketplace, so the *models* are the choice that matters,
    // not the company. All Chinese models (DeepSeek, Qwen, GLM, MiniMax, ERNIE,
    // Kimi) and `openrouter/free` (which can pick a Chinese host) are filtered
    // out both statically and in live `GET /api/v1/models` discovery.
    models: [
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "nvidia/nemotron-3.5-super-vl:free",
      "google/gemma-4-31b-it:free",
      "google/gemma-4-26b-a4b-it:free",
      "nvidia/nemotron-3.5-lightning:free",
      "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
      "meta/muse-ember-1.1:free",
      "recursive/flint-v1.1:free",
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
    sidelined:
      "Cerebras has no permanent free tier since 2026: it is a one-off trial credit that needs a card. CEREBRAS_ENABLED=1 to use it.",
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    kind: "openai",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    // Free for members of NVIDIA's developer program with no card, for
    // prototyping; live `/v1/models` discovery filters out all Chinese endpoints.
    models: [
      "nvidia/nemotron-3-ultra-550b-a55b",
      "nvidia/nemotron-3.5-super-vl",
      "mistralai/mistral-large-4-1t-a52b",
      "nvidia/llama-3.3-nemotron-super-49b-v5",
      "meta/llama-3.3-70b-instruct",
      "meta/llama-3.2-90b-vision-instruct",
      "google/gemma-4-31b-it",
    ],
    keyVars: ["NVIDIA_NIM_API_KEY"],
  },
  {
    id: "cohere",
    label: "Cohere",
    kind: "openai",
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    // Free Trial API key (no card, 20 RPM, 1,000 calls/month); Command A
    // Reasoning is also free up to rate limits.
    models: [
      "command-a-reasoning-08-2025",
      "command-a-03-2025",
      "command-a-vision-07-2025",
      "command-r-plus-08-2024",
      "command-r-08-2024",
    ],
    keyVars: ["COHERE_API_KEY"],
  },
  {
    id: "requesty",
    label: "Requesty",
    kind: "openai",
    baseUrl: "https://router.requesty.ai/v1",
    // 200 free requests/day across $0 non-Chinese models with no credit card.
    models: [
      "nvidia/nemotron-3-ultra-550b-a55b",
      "nvidia/nemotron-3-super-120b-a12b",
      "google/gemma-4-31b-it",
      "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
      "mistral/leanstral-1-5",
      "nvidia/muse-glimmer-30b",
      "poolside/laguna-m.1",
      "poolside/laguna-xs.2",
    ],
  },
  {
    id: "cloudflare",
    label: "Cloudflare Workers AI",
    kind: "openai",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1",
    // 10,000 Neurons a day on the free plan, resetting at 00:00 UTC, no card.
    // The account id is part of the URL, so both variables are needed.
    // Prefer the 70B/120B models on text-only questions; vision calls
    // automatically pick Gemma 4 26B, Llama 4 Scout, Mistral Small 3.1, or Llama 3.2 Vision.
    models: [
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "@cf/openai/gpt-oss-120b",
      "@cf/google/gemma-4-26b-a4b-it",
      "@cf/meta/llama-4-scout-17b-16e-instruct",
      "@cf/mistralai/mistral-small-3.1-24b-instruct",
      "@cf/meta/llama-3.2-11b-vision-instruct",
      "@cf/openai/gpt-oss-20b",
      "@cf/meta/llama-3.1-8b-instruct-fast",
    ],
    keyVars: ["CLOUDFLARE_API_TOKEN"],
    headers: {},
  },
  {
    id: "ovhcloud",
    label: "OVHcloud AI",
    kind: "openai",
    baseUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
    // Opt-in EU-hosted fallback (`OVHCLOUD_ENABLED=1` or `OVHCLOUD_API_KEY`).
    // Small 20B/30B models (`gpt-oss-20b`, `nemotron3-nano-30b`) produced broken
    // LaTeX/algebra, so only 70B/120B models are listed here.
    models: [
      "gpt-oss-120b",
      "Meta-Llama-3_3-70B-Instruct",
    ],
    allowAnonymous: true,
  },
  {
    id: "pollinations",
    label: "Pollinations AI",
    kind: "openai",
    baseUrl: "https://gen.pollinations.ai/v1",
    // OpenAI-compatible gateway with free Quest-earned balance (no card),
    // routing vision & chat models; Chinese vendors filtered out in arena.ts.
    models: ["gemini", "openai", "mistral"],
    keyVars: ["POLLINATIONS_KEY"],
  },
  {
    id: "github",
    label: "GitHub Models",
    kind: "openai",
    baseUrl: "https://models.github.ai/inference",
    // GitHub Models' free inference endpoint was retired in July 2026 and now
    // returns non-JSON 200 OK HTML/empty responses. Keep it out of the chain
    // unless explicitly enabled with GITHUB_ENABLED=1.
    models: [
      "openai/gpt-4o-mini",
      "openai/gpt-4.1-mini",
      "openai/gpt-4o",
      "meta/Llama-3.2-90B-Vision-Instruct",
    ],
    keyVars: ["GITHUB_MODELS_TOKEN"],
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    sidelined:
      "GitHub Models inference API was retired in July 2026 (non-JSON 200 OK). GITHUB_ENABLED=1 to use it.",
  },
  {
    id: "sambanova",
    label: "SambaNova",
    kind: "openai",
    baseUrl: "https://api.sambanova.ai/v1",
    // SambaNova's free tier started returning 402 ("A payment method is required")
    // on un-carded accounts. Keep it sidelined by default like Cerebras/Mistral;
    // SAMBANOVA_ENABLED=1 puts it back in the chain.
    models: [
      "Meta-Llama-3.3-70B-Instruct",
      "gpt-oss-120b",
    ],
    sidelined:
      "SambaNova now answers 402 (A payment method is required) without a card on file. SAMBANOVA_ENABLED=1 to use it.",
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
    sidelined:
      "Mistral's free mode answers 402 billing_no_api_budget for every call; the API needs a subscription. MISTRAL_ENABLED=1 to use it.",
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
];

/** Provider ids in the order they should be tried. */
export const DEFAULT_ORDER = SPECS.map((spec) => spec.id);

/** Why a provider is sitting out, for the admin card. */
export function sidelinedReasons(): Record<string, string> {
  const reasons: Record<string, string> = {};
  for (const spec of SPECS) if (spec.sidelined) reasons[spec.id] = spec.sidelined;
  return reasons;
}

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

  const rawOrder = (env.AI_PROVIDER_ORDER ?? "")
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean);

  for (const spec of SPECS) {
    const enabledFlag = /^(1|true|yes|on)$/i.test((env[`${spec.id.toUpperCase()}_ENABLED`] ?? "").trim());
    let apiKey = readKey(spec.id, spec.keyVars, env);
    if (!apiKey && spec.allowAnonymous && (enabledFlag || rawOrder.includes(spec.id))) {
      apiKey = "anonymous";
    }
    if (!apiKey) continue;

    // A provider whose free tier has gone is not "one more fallback", it is a
    // wasted call on every request: kept out of the chain unless the owner says
    // so explicitly, either with `<ID>_ENABLED=1` or by naming it in the order.
    if (spec.sidelined) {
      if (!enabledFlag && !rawOrder.includes(spec.id)) continue;
    }

    const template = (env[`${spec.id.toUpperCase()}_BASE_URL`] ?? "").trim() || spec.baseUrl;
    // `{CLOUDFLARE_ACCOUNT_ID}` and friends: a base URL that is partly account id
    // is substituted here, and a missing variable means the provider is skipped
    // rather than called at a URL with a placeholder in it.
    const missing = (template.match(/\{([A-Z0-9_]+)\}/g) ?? []).filter(
      (token) => !(env[token.slice(1, -1)] ?? "").trim(),
    );
    if (missing.length) continue;
    const baseUrl = template.replace(/\{([A-Z0-9_]+)\}/g, (_, name: string) => (env[name] ?? "").trim());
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
