import type { ProviderConfig } from "./config";

/**
 * Model discovery & filtering for the Arena API (`https://api.arena.ai/v1`).
 *
 * `GET /v1/models` returns every model enabled on the workspace's API key.
 * Because the owner wants **all non-Chinese models**, we:
 *   1. Fetch the live model list from `/v1/models` (cached per lambda for 10m).
 *   2. Exclude `arena-auto` / router aliases (which route opaquely and can pick
 *      Chinese models) and every known Chinese vendor / model family.
 *   3. Rank the remaining models so strong reasoning/STEM models (Claude, GPT,
 *      Gemini, Grok, Llama, Mistral, Nemotron…) are tried first while keeping
 *      every non-Chinese model in the fallback chain.
 */

export interface ArenaModelEntry {
  id: string;
  owned_by?: string;
  provider?: string;
  name?: string;
}

const ROUTER_PATTERN = /^(?:arena-auto|arena-router|auto)$|(?:\b|-|_)router(?:\b|-|_|$)/i;

const CHINESE_VENDOR_OR_MODEL_PATTERN = new RegExp(
  [
    // DeepSeek
    "deepseek",
    // Alibaba / Qwen / Tongyi / Wan
    "qwen",
    "qwq",
    "tongyi",
    "alibaba",
    "(?:^|[/_:-])wan(?:2|\\d|-|$)",
    // Moonshot / Kimi
    "kimi",
    "moonshot",
    // Zhipu / Z.ai / GLM / ChatGLM
    "glm",
    "chatglm",
    "zhipu",
    "z-ai",
    "z\\.ai",
    "(?:^|[/_:-])zai(?:[/_:-]|$)",
    // MiniMax
    "minimax",
    "abab",
    // Baidu / Ernie
    "ernie",
    "baidu",
    // ByteDance / Doubao / Seed / Skylark
    "doubao",
    "bytedance",
    "skylark",
    "(?:^|[/_:-])seed(?:[/_:-]|\\d|$)",
    // 01.AI / Yi
    "01-ai",
    "01ai",
    "(?:^|[/_:-])yi(?:[/_:-]|\\d|$)",
    // StepFun
    "stepfun",
    "(?:^|[/_:-])step-",
    // Baichuan / Tencent Hunyuan / SenseTime / iFlytek / Xiaomi / Meituan / Ant / InternLM / Skywork / BAAI
    "baichuan",
    "hunyuan",
    "tencent",
    "sensenova",
    "sensetime",
    "iflytek",
    "(?:^|[/_:-])spark-",
    "xiaomi",
    "(?:^|[/_:-])mimo(?:[/_:-]|\\d|$)",
    "meituan",
    "longcat",
    "inclusionai",
    "(?:^|[/_:-])(?:ling|ring)-(?:mini|flash|1t|2|3)",
    "internlm",
    "internvl",
    "skywork",
    "kunlun",
    "baai",
    "aquila",
    "cogvlm",
    "modelscope",
  ].join("|"),
  "i",
);

export function isChineseOrRouterArenaModel(
  id: string,
  meta?: Pick<ArenaModelEntry, "owned_by" | "provider" | "name">,
): boolean {
  const fields = [id, meta?.owned_by, meta?.provider, meta?.name]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean);
  if (!fields.length) return true;
  return fields.some(
    (field) => ROUTER_PATTERN.test(field) || CHINESE_VENDOR_OR_MODEL_PATTERN.test(field),
  );
}

/** Lower number = higher priority when walking non-Chinese Arena models. */
export function rankArenaModel(id: string): number {
  const s = id.toLowerCase();
  if (/claude/.test(s)) {
    if (/haiku/.test(s)) return 3;
    return 0;
  }
  if (/^(?:openai\/)?(?:gpt-|o1\b|o3\b|o4\b|chatgpt-)/.test(s)) {
    if (/(?:mini|nano)\b/.test(s)) return 3;
    return 1;
  }
  if (/gemini/.test(s)) {
    if (/lite\b/.test(s)) return 3;
    return 2;
  }
  if (/grok|llama-4|mistral-(?:large|medium)|nemotron/.test(s)) {
    return 3;
  }
  return 4;
}

export function filterAndOrderArenaModels(
  rawModels: ArenaModelEntry[],
  preferred: string[] = [],
): string[] {
  const cleanPreferred = preferred
    .map((m) => m.trim())
    .filter((m) => Boolean(m) && !isChineseOrRouterArenaModel(m));

  const discovered = rawModels
    .filter((entry) => entry && typeof entry.id === "string" && entry.id.trim().length > 0)
    .filter((entry) => !isChineseOrRouterArenaModel(entry.id, entry))
    .map((entry) => entry.id.trim());

  const uniqueDiscovered = [...new Set(discovered)].sort((a, b) => {
    const tierDiff = rankArenaModel(a) - rankArenaModel(b);
    if (tierDiff !== 0) return tierDiff;
    return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
  });

  const merged: string[] = [];
  const seen = new Set<string>();
  for (const id of [...cleanPreferred, ...uniqueDiscovered]) {
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(id);
  }
  return merged;
}

const DISCOVERY_TTL_MS = 10 * 60 * 1000;
const modelCache = new Map<string, { at: number; models: string[] }>();

function cacheKey(config: ProviderConfig): string {
  return `${config.baseUrl}|${config.apiKey.slice(0, 12)}|${config.apiKey.length}`;
}

export function getCachedArenaModels(config: ProviderConfig, now = Date.now()): string[] | null {
  const cached = modelCache.get(cacheKey(config));
  if (!cached) return null;
  if (now - cached.at >= DISCOVERY_TTL_MS) return null;
  return cached.models;
}

export function __resetArenaModelCache(): void {
  modelCache.clear();
}

function readPreferredArenaModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = (env.ARENA_MODEL ?? "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

/**
 * Fetches `GET ${baseUrl}/models` from Arena API, removes all Chinese models
 * and opaque routers, and returns the ordered non-Chinese model IDs.
 * Falls back to `config.models` if discovery fails or returns empty.
 */
export async function discoverArenaModels(
  config: ProviderConfig,
  options?: { force?: boolean; env?: NodeJS.ProcessEnv },
): Promise<string[]> {
  const preferred = readPreferredArenaModels(options?.env);
  if (!options?.force) {
    const cached = getCachedArenaModels(config);
    if (cached) return filterAndOrderArenaModels(cached.map((id) => ({ id })), preferred);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`${config.baseUrl}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        ...(config.headers ?? {}),
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return filterAndOrderArenaModels(config.models.map((id) => ({ id })), preferred);
    }
    const json = (await response.json().catch(() => null)) as {
      data?: ArenaModelEntry[];
      models?: ArenaModelEntry[];
    } | null;
    const rawList = Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.models)
        ? json.models
        : [];
    const ordered = filterAndOrderArenaModels(rawList, preferred);
    if (ordered.length) {
      modelCache.set(cacheKey(config), { at: Date.now(), models: ordered });
      return ordered;
    }
  } catch {
    /* network/timeout errors fall back cleanly to built-in non-Chinese list */
  } finally {
    clearTimeout(timer);
  }

  return filterAndOrderArenaModels(config.models.map((id) => ({ id })), preferred);
}
