import type { ProviderConfig } from "./config";

/**
 * Model discovery & non-Chinese filtering for multi-model AI gateways
 * (`arena`, `openrouter`, `nvidia`).
 *
 * Every dynamic catalog fetches `GET ${baseUrl}/models` (cached per lambda)
 * and strips out opaque routers plus every known Chinese vendor/model family
 * (`DeepSeek`, `Qwen`, `Kimi/Moonshot`, `GLM/Zhipu/Z.ai`, `MiniMax`,
 * `Doubao/Seed/ByteDance`, `Ernie/Baidu`, `Yi/01.AI`, `StepFun`, `Hunyuan`, etc.).
 */

export interface ArenaModelEntry {
  id: string;
  owned_by?: string;
  provider?: string;
  name?: string;
  input_price?: number | string | null;
  output_price?: number | string | null;
  supports_vision?: boolean;
  supported_endpoints?: string[];
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
  };
}

const ROUTER_PATTERN = /^(?:arena-auto|arena-router|openrouter\/free|auto)$|(?:\b|-|_|\/)router(?:\b|-|_|$)/i;

const NON_CHAT_PATTERN =
  /(?:toolcall|moderation|content-safety|guard\b|shield|embed|rerank|nvclip|\bparse\b|translate|\briva\b|\btts\b|\basr\b|whisper|lyria|flux\b|sdxl|diffusion|image-gen|audio-only|cosmos|paligemma|deplot|corrdiff|fourcast|protein|molmim|bionemo|trellis)/i;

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

/** Lower number = higher priority for non-Chinese free/open catalogs (OpenRouter / NVIDIA). */
export function rankFreeOpenModel(id: string): number {
  const s = id.toLowerCase();
  if (/nemotron-3-ultra|mistral-large-4|llama-3\.3-nemotron-super/.test(s)) return 0;
  if (/nemotron-3\.5-super|gemma-4-31b|llama-4|llama-3\.3-70b|llama-3\.2-90b/.test(s)) return 1;
  if (/gemma-4-26b|nemotron-3\.5-lightning|nemotron-3-super|nemotron-3-nano|mistral/.test(s)) return 2;
  if (/muse-ember|flint|laguna|gemma-3|phi-4|gpt-oss/.test(s)) return 3;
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

  return dedupeKeepOrder([...cleanPreferred, ...uniqueDiscovered]);
}

const discoveredVisionByProvider = new Map<string, Set<string>>();

function entrySupportsVision(entry: ArenaModelEntry): boolean | null {
  if (typeof entry.supports_vision === "boolean") return entry.supports_vision;
  const inputs = entry.architecture?.input_modalities;
  if (Array.isArray(inputs) && inputs.length > 0) {
    return inputs.some((m) => String(m).toLowerCase() === "image");
  }
  const modality = entry.architecture?.modality;
  if (typeof modality === "string" && modality.includes("->")) {
    return /\bimage\b/i.test(modality.split("->")[0] ?? "");
  }
  return null;
}

function recordVisionCapabilities(providerId: string, entries: ArenaModelEntry[]): void {
  const visionSet = new Set<string>();
  for (const entry of entries) {
    if (!entry || typeof entry.id !== "string") continue;
    if (entrySupportsVision(entry) === true) visionSet.add(entry.id.trim());
  }
  if (visionSet.size > 0) discoveredVisionByProvider.set(providerId, visionSet);
}

/** True when live `/models` metadata for `providerId` confirmed image input for `model`. */
export function hasDiscoveredVisionSupport(providerId: string, model: string): boolean {
  return discoveredVisionByProvider.get(providerId)?.has(model) ?? false;
}

export function filterAndOrderOpenRouterFreeModels(
  rawModels: ArenaModelEntry[],
  preferred: string[] = [],
): string[] {
  const cleanPreferred = preferred
    .map((m) => m.trim())
    .filter((m) => Boolean(m) && m.endsWith(":free") && !isChineseOrRouterArenaModel(m));

  const validEntries = rawModels
    .filter((entry) => entry && typeof entry.id === "string" && entry.id.trim().endsWith(":free"))
    .filter((entry) => !isChineseOrRouterArenaModel(entry.id, entry))
    .filter((entry) => !NON_CHAT_PATTERN.test(entry.id))
    .filter((entry) => {
      const outs = entry.architecture?.output_modalities;
      return !Array.isArray(outs) || outs.length === 0 || outs.includes("text");
    });

  recordVisionCapabilities("openrouter", validEntries);
  const discovered = validEntries.map((entry) => entry.id.trim());

  const uniqueDiscovered = [...new Set(discovered)].sort((a, b) => {
    const tierDiff = rankFreeOpenModel(a) - rankFreeOpenModel(b);
    if (tierDiff !== 0) return tierDiff;
    return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
  });

  return dedupeKeepOrder([...cleanPreferred, ...uniqueDiscovered]);
}

export function filterAndOrderNvidiaModels(
  rawModels: ArenaModelEntry[],
  preferred: string[] = [],
): string[] {
  const cleanPreferred = preferred
    .map((m) => m.trim())
    .filter((m) => Boolean(m) && !isChineseOrRouterArenaModel(m));

  const discovered = rawModels
    .filter((entry) => entry && typeof entry.id === "string" && entry.id.trim().length > 0)
    .filter((entry) => !isChineseOrRouterArenaModel(entry.id, entry))
    .filter((entry) => !NON_CHAT_PATTERN.test(entry.id))
    .map((entry) => entry.id.trim());

  const uniqueDiscovered = [...new Set(discovered)].sort((a, b) => {
    const tierDiff = rankFreeOpenModel(a) - rankFreeOpenModel(b);
    if (tierDiff !== 0) return tierDiff;
    return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
  });

  return dedupeKeepOrder([...cleanPreferred, ...uniqueDiscovered]);
}

export function filterAndOrderRequestyFreeModels(
  rawModels: ArenaModelEntry[],
  preferred: string[] = [],
): string[] {
  const cleanPreferred = preferred
    .map((m) => m.trim())
    .filter((m) => Boolean(m) && !isChineseOrRouterArenaModel(m));

  const validEntries = rawModels
    .filter((entry) => entry && typeof entry.id === "string" && entry.id.trim().length > 0)
    .filter((entry) => {
      if (entry.input_price == null && entry.output_price == null) return true;
      return Number(entry.input_price) === 0 && Number(entry.output_price) === 0;
    })
    .filter((entry) => !isChineseOrRouterArenaModel(entry.id, entry))
    .filter((entry) => !NON_CHAT_PATTERN.test(entry.id));

  recordVisionCapabilities("requesty", validEntries);
  const discovered = validEntries.map((entry) => entry.id.trim());

  const uniqueDiscovered = [...new Set(discovered)].sort((a, b) => {
    const tierDiff = rankFreeOpenModel(a) - rankFreeOpenModel(b);
    if (tierDiff !== 0) return tierDiff;
    return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
  });

  return dedupeKeepOrder([...cleanPreferred, ...uniqueDiscovered]);
}

export function filterAndOrderPollinationsModels(
  rawModels: ArenaModelEntry[],
  preferred: string[] = [],
): string[] {
  const cleanPreferred = preferred
    .map((m) => m.trim())
    .filter((m) => Boolean(m) && !isChineseOrRouterArenaModel(m));

  const validEntries = rawModels
    .filter((entry) => entry && typeof entry.id === "string" && entry.id.trim().length > 0)
    .filter((entry) => !isChineseOrRouterArenaModel(entry.id, entry))
    .filter((entry) => !NON_CHAT_PATTERN.test(entry.id))
    .filter((entry) => {
      const eps = entry.supported_endpoints;
      return !Array.isArray(eps) || eps.length === 0 || eps.includes("/v1/chat/completions");
    });

  recordVisionCapabilities("pollinations", validEntries);
  const discovered = validEntries.map((entry) => entry.id.trim());

  const uniqueDiscovered = [...new Set(discovered)].sort((a, b) => {
    const tierDiff = rankArenaModel(a) - rankArenaModel(b);
    if (tierDiff !== 0) return tierDiff;
    return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
  });

  return dedupeKeepOrder([...cleanPreferred, ...uniqueDiscovered]);
}

function dedupeKeepOrder(items: string[]): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const id of items) {
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(id);
  }
  return merged;
}

const DISCOVERY_TTL_MS = 10 * 60 * 1000;
const modelCache = new Map<string, { at: number; models: string[] }>();

function cacheKey(config: ProviderConfig): string {
  return `${config.id}|${config.baseUrl}|${config.apiKey.slice(0, 12)}|${config.apiKey.length}`;
}

export function getCachedArenaModels(config: ProviderConfig, now = Date.now()): string[] | null {
  const cached = modelCache.get(cacheKey(config));
  if (!cached) return null;
  if (now - cached.at >= DISCOVERY_TTL_MS) return null;
  return cached.models;
}

export const getCachedDiscoveredModels = getCachedArenaModels;

export function __resetArenaModelCache(): void {
  modelCache.clear();
  discoveredVisionByProvider.clear();
}

function readPreferredModels(id: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = (env[`${id.toUpperCase()}_MODEL`] ?? "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

async function fetchCatalogEntries(config: ProviderConfig, sendAuth = true): Promise<ArenaModelEntry[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const headers: Record<string, string> = { ...(config.headers ?? {}) };
    if (sendAuth && config.apiKey && config.apiKey !== "anonymous") {
      headers.Authorization = `Bearer ${config.apiKey}`;
    }
    const response = await fetch(`${config.baseUrl}/models`, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const json = (await response.json().catch(() => null)) as {
      data?: ArenaModelEntry[];
      models?: ArenaModelEntry[];
    } | null;
    if (Array.isArray(json?.data)) return json.data;
    if (Array.isArray(json?.models)) return json.models;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverArenaModels(
  config: ProviderConfig,
  options?: { force?: boolean; env?: NodeJS.ProcessEnv },
): Promise<string[]> {
  const preferred = readPreferredModels("arena", options?.env);
  if (!options?.force) {
    const cached = getCachedArenaModels(config);
    if (cached) return filterAndOrderArenaModels(cached.map((id) => ({ id })), preferred);
  }

  const rawList = await fetchCatalogEntries(config, true);
  if (rawList) {
    const ordered = filterAndOrderArenaModels(rawList, preferred);
    if (ordered.length) {
      modelCache.set(cacheKey(config), { at: Date.now(), models: ordered });
      return ordered;
    }
  }

  return filterAndOrderArenaModels(config.models.map((id) => ({ id })), preferred);
}

export async function discoverOpenRouterFreeModels(
  config: ProviderConfig,
  options?: { force?: boolean; env?: NodeJS.ProcessEnv },
): Promise<string[]> {
  const preferred = readPreferredModels("openrouter", options?.env);
  if (!options?.force) {
    const cached = getCachedDiscoveredModels(config);
    if (cached) return filterAndOrderOpenRouterFreeModels(cached.map((id) => ({ id })), preferred);
  }

  // OpenRouter's /models endpoint is public and includes pricing/modalities.
  const rawList = await fetchCatalogEntries(config, false);
  if (rawList) {
    const ordered = filterAndOrderOpenRouterFreeModels(rawList, preferred);
    if (ordered.length) {
      modelCache.set(cacheKey(config), { at: Date.now(), models: ordered });
      return ordered;
    }
  }

  return filterAndOrderOpenRouterFreeModels(config.models.map((id) => ({ id })), preferred);
}

export async function discoverNvidiaModels(
  config: ProviderConfig,
  options?: { force?: boolean; env?: NodeJS.ProcessEnv },
): Promise<string[]> {
  const preferred = readPreferredModels("nvidia", options?.env);
  if (!options?.force) {
    const cached = getCachedDiscoveredModels(config);
    if (cached) return filterAndOrderNvidiaModels(cached.map((id) => ({ id })), preferred);
  }

  const rawList = await fetchCatalogEntries(config, true);
  if (rawList) {
    const ordered = filterAndOrderNvidiaModels(rawList, preferred);
    if (ordered.length) {
      modelCache.set(cacheKey(config), { at: Date.now(), models: ordered });
      return ordered;
    }
  }

  return filterAndOrderNvidiaModels(config.models.map((id) => ({ id })), preferred);
}

export async function discoverRequestyFreeModels(
  config: ProviderConfig,
  options?: { force?: boolean; env?: NodeJS.ProcessEnv },
): Promise<string[]> {
  const preferred = readPreferredModels("requesty", options?.env);
  if (!options?.force) {
    const cached = getCachedDiscoveredModels(config);
    if (cached) return filterAndOrderRequestyFreeModels(cached.map((id) => ({ id })), preferred);
  }

  // Requesty's /models endpoint is public and reports $0 input/output pricing.
  const rawList = await fetchCatalogEntries(config, false);
  if (rawList) {
    const ordered = filterAndOrderRequestyFreeModels(rawList, preferred);
    if (ordered.length) {
      modelCache.set(cacheKey(config), { at: Date.now(), models: ordered });
      return ordered;
    }
  }

  return filterAndOrderRequestyFreeModels(config.models.map((id) => ({ id })), preferred);
}

export async function discoverPollinationsModels(
  config: ProviderConfig,
  options?: { force?: boolean; env?: NodeJS.ProcessEnv },
): Promise<string[]> {
  const preferred = readPreferredModels("pollinations", options?.env);
  if (!options?.force) {
    const cached = getCachedDiscoveredModels(config);
    if (cached) return filterAndOrderPollinationsModels(cached.map((id) => ({ id })), preferred);
  }

  const rawList = await fetchCatalogEntries(config, true);
  if (rawList) {
    const ordered = filterAndOrderPollinationsModels(rawList, preferred);
    if (ordered.length) {
      modelCache.set(cacheKey(config), { at: Date.now(), models: ordered });
      return ordered;
    }
  }

  return filterAndOrderPollinationsModels(config.models.map((id) => ({ id })), preferred);
}

export async function discoverProviderModels(
  config: ProviderConfig,
  options?: { force?: boolean; env?: NodeJS.ProcessEnv },
): Promise<string[] | undefined> {
  if (config.id === "arena") return discoverArenaModels(config, options);
  if (config.id === "openrouter") return discoverOpenRouterFreeModels(config, options);
  if (config.id === "nvidia") return discoverNvidiaModels(config, options);
  if (config.id === "requesty") return discoverRequestyFreeModels(config, options);
  if (config.id === "pollinations") return discoverPollinationsModels(config, options);
  return undefined;
}
