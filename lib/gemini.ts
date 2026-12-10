import { GoogleGenAI } from "@google/genai";

/**
 * Model selection with retries and automatic fallback.
 *
 * Two failure modes show up in practice:
 *  - RETIRED MODEL (`404 models/… is no longer available to new users`) → never retry
 *    that id, move to the next one in the chain and remember the winner.
 *  - OVERLOADED (`503 UNAVAILABLE`, `429 RESOURCE_EXHAUSTED`, "high demand") → retry
 *    the same model with backoff, then try the next model, so a Google-side spike
 *    never surfaces as a hard failure on the first click.
 *
 * Override the preferred model with the `GEMINI_MODEL` env var (server side only).
 */
export const DEFAULT_MODEL_CHAIN = [
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-flash-latest",
] as const;

/** Attempts per model for transient (capacity) errors, with backoff between them. */
const MAX_TRIES_PER_MODEL = 2;
const BACKOFF_MS = [900, 2200];

/** A per-minute quota rejection needs seconds, not milliseconds, before it clears. */
function isQuotaError(error: unknown): boolean {
  const status = errorStatus(error);
  if (status === 429) return true;
  return /429|RESOURCE_EXHAUSTED|rate limit|quota|per minute|tokens per/i.test(errorText(error));
}

let workingModel: string | null = null;

export function configuredModel(): string | null {
  const value = (process.env.GEMINI_MODEL ?? "").trim();
  return value || null;
}

/** Ordered, de-duplicated list of models to try for this request. */
export function candidateModels(): string[] {
  const configured = configuredModel();
  const chain = configured
    ? [configured, ...DEFAULT_MODEL_CHAIN.filter((m) => m !== configured)]
    : [...DEFAULT_MODEL_CHAIN];
  const preferred = workingModel ? [workingModel, ...chain.filter((m) => m !== workingModel)] : chain;
  return Array.from(new Set(preferred));
}

export function activeModel(): string {
  return workingModel ?? configuredModel() ?? DEFAULT_MODEL_CHAIN[0];
}

function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.message} ${(error as { statusText?: string }).statusText ?? ""}`;
  return String(error ?? "");
}

function errorStatus(error: unknown): number | undefined {
  const err = error as { status?: number; code?: number } | undefined;
  const status = err?.status ?? err?.code;
  return typeof status === "number" ? status : undefined;
}

/** "This model does not exist / is retired for your key" — do not retry it. */
export function isModelUnavailable(error: unknown): boolean {
  if (errorStatus(error) === 404) return true;
  return /404|NOT_FOUND|no longer available|not found|does not exist|unsupported model|not supported for/i.test(
    errorText(error),
  );
}

/** Google-side capacity / quota hiccup — worth another try. */
export function isTransient(error: unknown): boolean {
  const status = errorStatus(error);
  if (status && [429, 500, 502, 503, 504].includes(status)) return true;
  return /503|UNAVAILABLE|overloaded|high demand|spikes in demand|429|RESOURCE_EXHAUSTED|rate limit|quota|temporarily|timeout|ETIMEDOUT|ECONNRESET/i.test(
    errorText(error),
  );
}

export interface GeminiUsage {
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

export class GeminiConfigError extends Error {}
export class GeminiBusyError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface GenerateArgs {
  parts: unknown[];
  schema: unknown;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
}

/**
 * Sends one JSON-mode request, walking the model chain until one answers.
 * Returns the parsed JSON plus the model that produced it.
 */
export async function generateJson<T>({
  parts,
  schema,
  temperature = 0.1,
  topP = 0.95,
  maxOutputTokens = 65536,
}: GenerateArgs): Promise<{ data: T; model: string; finishReason?: string; usage?: GeminiUsage }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiConfigError(
      "GEMINI_API_KEY is not configured on the server. Add it to Vercel → Settings → Environment Variables, then redeploy.",
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const tried: string[] = [];
  let lastError: unknown;
  let sawBusy = false;

  for (const model of candidateModels()) {
    tried.push(model);
    for (let attempt = 0; attempt < MAX_TRIES_PER_MODEL; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: parts as never }],
          config: {
            responseMimeType: "application/json",
            responseSchema: schema as never,
            temperature,
            topP,
            maxOutputTokens,
          },
        });
        workingModel = model;
        const text = response.text ?? "";
        const usage = response.usageMetadata;
        return {
          data: (text.trim() ? JSON.parse(text) : {}) as T,
          model,
          finishReason: response.candidates?.[0]?.finishReason,
          usage: usage
            ? {
                promptTokens: usage.promptTokenCount ?? 0,
                outputTokens: usage.candidatesTokenCount ?? 0,
                thoughtTokens: usage.thoughtsTokenCount ?? 0,
                totalTokens: usage.totalTokenCount ?? 0,
              }
            : undefined,
        };
      } catch (error) {
        lastError = error;
        if (isModelUnavailable(error)) break; // retired id → next model, no retry
        if (!isTransient(error)) throw error; // real config error → surface it
        sawBusy = true;
        if (attempt + 1 < MAX_TRIES_PER_MODEL) {
          await sleep(isQuotaError(error) ? 4000 : (BACKOFF_MS[attempt] ?? 2000));
        }
      }
    }
  }

  if (sawBusy) {
    throw new GeminiBusyError(
      "Gemini is temporarily overloaded or rate-limited on Google's side (503 “high demand” / 429 quota) — nothing is wrong with your setup. " +
        `Models tried: ${tried.join(", ")}. Wait 30–60 seconds and press the button again; ` +
        "extraction and solution generation both retry automatically. If it keeps happening, set GEMINI_MODEL to a different model in Vercel.",
    );
  }

  const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : "";
  throw new Error(
    `None of these Gemini models is available for this API key: ${tried.join(", ")}. ` +
      "Set GEMINI_MODEL (Vercel → Settings → Environment Variables) to a model your key can use — " +
      "see https://ai.google.dev/gemini-api/docs/models." +
      detail,
  );
}
