import { GoogleGenAI } from "@google/genai";

/**
 * Model selection with automatic fallback.
 *
 * Google retires model ids for new API keys — e.g. `models/gemini-2.5-flash` answers
 * 404 "no longer available to new users". That used to surface as a raw 404 in the
 * admin panel. Here we try the configured model first, then the current generation,
 * then a lite / last-resort alias, and remember whichever one actually answered so
 * later calls skip the dead ids.
 *
 * Override the preferred model with the `GEMINI_MODEL` env var (server side only).
 */
export const DEFAULT_MODEL_CHAIN = [
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-flash-latest",
] as const;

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

/** True for "this model does not exist / is retired for you" style failures. */
export function isModelUnavailable(error: unknown): boolean {
  const err = error as { status?: number; code?: number; message?: string } | undefined;
  const status = err?.status ?? err?.code;
  if (status === 404) return true;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /404|NOT_FOUND|no longer available|not found|does not exist|unsupported model|not supported for/i.test(message);
}

export class GeminiConfigError extends Error {}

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
export async function generateJson<T>({ parts, schema, temperature = 0.1, topP = 0.95, maxOutputTokens = 65536 }: GenerateArgs): Promise<{
  data: T;
  model: string;
  finishReason?: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiConfigError(
      "GEMINI_API_KEY is not configured on the server. Add it to Vercel → Settings → Environment Variables, then redeploy.",
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const tried: string[] = [];
  let lastError: unknown;

  for (const model of candidateModels()) {
    tried.push(model);
    try {
      const response = await ai.models.generateContent({
        model,
        // `parts` are protobuf-ish shapes accepted by the SDK.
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
      return {
        data: (text.trim() ? JSON.parse(text) : {}) as T,
        model,
        finishReason: response.candidates?.[0]?.finishReason,
      };
    } catch (error) {
      lastError = error;
      if (!isModelUnavailable(error)) throw error;
    }
  }

  const detail = lastError instanceof Error ? ` Last error: ${lastError.message}` : "";
  throw new Error(
    `None of these Gemini models is available for this API key: ${tried.join(", ")}. ` +
      "Set GEMINI_MODEL (Vercel → Settings → Environment Variables) to a model your key can use — " +
      "see https://ai.google.dev/gemini-api/docs/models." +
      detail,
  );
}
