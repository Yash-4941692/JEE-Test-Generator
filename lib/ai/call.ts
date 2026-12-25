import { GoogleGenAI } from "@google/genai";
import type { JsonSchema } from "./schema";
import { describeSchema } from "./schema";
import type { ProviderConfig } from "./config";

/**
 * Two ways of asking a model for JSON, and nothing else.
 *
 * Gemini gets a real `responseSchema`; everyone else gets the same contract in
 * words plus `response_format: json_object`. Callers see one shape either way —
 * raw text that `index.ts` parses and validates against the contract.
 */

export interface CallArgs {
  prompt: string;
  schema: JsonSchema;
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  /** Optional question diagram URLs or `data:image/...;base64,...` URIs. */
  images?: string[];
  /** Optional epoch-ms deadline so a slow provider never pushes a serverless route into a 504. */
  deadlineAt?: number;
}

function parseDataUri(url: string): { mimeType: string; data: string } | null {
  const match = url.trim().match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const data = match[2].replace(/\s+/g, "");
  return data ? { mimeType: match[1].toLowerCase(), data } : null;
}

export class ProviderError extends Error {
  status?: number;
  retryAfterMs?: number;
  constructor(message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export class AiDeadlineError extends Error {
  constructor(message = "AI request budget exhausted before a provider answered.") {
    super(message);
    this.name = "AiDeadlineError";
  }
}

function parseHeaderDelayMs(headers: Headers): number | undefined {
  const retryAfter = headers.get("retry-after")?.trim();
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs * 1000);
    const until = Date.parse(retryAfter);
    if (!Number.isNaN(until) && until > Date.now()) return until - Date.now();
  }
  const reset = headers.get("x-ratelimit-reset")?.trim();
  if (reset) {
    const num = Number(reset);
    if (Number.isFinite(num) && num > 1_000_000_000_000) {
      const delta = num - Date.now();
      if (delta > 0) return delta;
    } else if (Number.isFinite(num) && num > 1_000_000_000) {
      const delta = num * 1000 - Date.now();
      if (delta > 0) return delta;
    }
  }
  return undefined;
}

function timeoutMs(): number {
  const raw = Number(process.env.AI_TIMEOUT_MS ?? "");
  return Number.isFinite(raw) && raw >= 5_000 ? raw : 45_000;
}

export async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, deadlineAt?: number): Promise<T> {
  const remainingMs = deadlineAt !== undefined ? deadlineAt - Date.now() : Infinity;
  if (remainingMs < 1_500) {
    throw new AiDeadlineError();
  }
  const limitMs = Math.min(timeoutMs(), remainingMs);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      if (deadlineAt !== undefined && Date.now() >= deadlineAt - 250) {
        reject(new AiDeadlineError());
      } else {
        reject(new ProviderError(`No answer within ${Math.round(limitMs / 1000)}s`, 504));
      }
    }, limitMs);
  });
  try {
    const workPromise = work(controller.signal);
    // Avoid unhandled rejection if the timeout wins the race and work settles later.
    workPromise.catch(() => undefined);
    return await Promise.race([workPromise, timeoutPromise]);
  } catch (error) {
    if (error instanceof AiDeadlineError) throw error;
    if (controller.signal.aborted) {
      if (deadlineAt !== undefined && Date.now() >= deadlineAt - 250) {
        throw new AiDeadlineError();
      }
      throw new ProviderError(`No answer within ${Math.round(limitMs / 1000)}s`, 504);
    }
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const SYSTEM_INSTRUCTION =
  "You are a JEE Main physics, chemistry, and mathematics answer-key writer. Reply with a single JSON object matching the schema and nothing else: no preamble, no Markdown fences. Write equation-first, step-by-step solutions like a coaching institute answer key: put every key formula, substitution, and algebraic step on its own $$...$$ display-math line instead of summarizing calculations in English prose. Never compress multiple derivation steps onto one long sentence line, never pad with narrative essays or scratchpad self-corrections, and never fudge a step or cite an answer key to force a result.";

// ---------------------------------------------------------------------------
// Gemini
// ---------------------------------------------------------------------------

export async function callGemini(
  config: ProviderConfig,
  model: string,
  args: CallArgs,
): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: config.apiKey });
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: args.prompt },
  ];
  for (const image of (args.images ?? []).slice(0, 4)) {
    const inline = parseDataUri(image);
    if (inline) parts.push({ inlineData: inline });
  }
  return withTimeout(async (signal) => {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          abortSignal: signal,
          systemInstruction: SYSTEM_INSTRUCTION,
          responseMimeType: "application/json",
          responseSchema: args.schema as never,
          temperature: args.temperature,
          topP: args.topP,
          maxOutputTokens: args.maxOutputTokens,
        },
      });
      return response.text ?? "";
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      // Gemma models on Google AI Studio occasionally reject systemInstruction
      // or structured responseSchema; retry plainly with instruction inline.
      if (/^gemma-/i.test(model) && /\b400\b|INVALID_ARGUMENT|systemInstruction|responseSchema|responseMimeType|JSON mode/i.test(msg)) {
        const plainParts: typeof parts = [
          {
            text: `${SYSTEM_INSTRUCTION}\n\nJSON contract:\n${describeSchema(args.schema)}\n\n${args.prompt}`,
          },
          ...parts.slice(1),
        ];
        const retry = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: plainParts }],
          config: {
            abortSignal: signal,
            temperature: args.temperature,
            topP: args.topP,
            maxOutputTokens: args.maxOutputTokens,
          },
        });
        return retry.text ?? "";
      }
      throw error;
    }
  }, args.deadlineAt);
}

// ---------------------------------------------------------------------------
// Anything OpenAI-shaped
// ---------------------------------------------------------------------------

interface ChatResponse {
  choices?: Array<{
    message?: { content?: string | Array<{ type?: string; text?: string }> | null };
    finish_reason?: string;
  }>;
  error?: { message?: string; type?: string; code?: string | number };
}

function extractChoiceText(json: unknown): string | null {
  const content = (json as ChatResponse | null)?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
    return joined || null;
  }
  return null;
}

function errorMessage(json: unknown, fallback: string): string {
  const body = json as ChatResponse | null;
  const message = typeof body?.error?.message === "string" ? body.error.message.trim() : "";
  const code =
    typeof body?.error?.code === "string" || typeof body?.error?.code === "number"
      ? String(body.error.code).trim()
      : "";
  if (message && code && !message.toLowerCase().includes(code.toLowerCase())) {
    return `${code}: ${message}`;
  }
  return message || code || fallback;
}

export async function callOpenAiCompatible(
  config: ProviderConfig,
  model: string,
  args: CallArgs,
): Promise<string> {
  const url = `${config.baseUrl}/chat/completions`;
  const userText = `${args.prompt}\n\n${describeSchema(args.schema)}`;
  const images = (args.images ?? []).filter((img) => /^data:image\/|^https?:\/\//i.test(img.trim())).slice(0, 4);
  const userContent = images.length
    ? [
        { type: "text" as const, text: userText },
        ...images.map((image) => ({ type: "image_url" as const, image_url: { url: image } })),
      ]
    : userText;

  const body = {
    model,
    messages: [
      {
        role: "system",
        content: SYSTEM_INSTRUCTION,
      },
      { role: "user", content: userContent },
    ],
    temperature: args.temperature,
    top_p: args.topP,
    max_tokens: args.maxOutputTokens,
    response_format: { type: "json_object" },
  };

  return withTimeout(async (signal) => {
    const authHeaders: Record<string, string> =
      config.apiKey && config.apiKey !== "anonymous"
        ? { Authorization: `Bearer ${config.apiKey}` }
        : {};
    const post = (payload: unknown) =>
      fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
          ...(config.headers ?? {}),
        },
        body: JSON.stringify(payload),
        signal,
      });

    let response = await post(body);

    // Cloudflare Workers AI requires a one-time `'agree'` prompt on Meta Llama
    // models before inference is unlocked (`403 Model Agreement`). Cloudflare's
    // docs specify posting `{"prompt":"agree"}` to `/ai/run/{model}` (some
    // models also accept chat completions). Submit both and retry once.
    if (response.status === 403) {
      const text = await response.clone().text().catch(() => "");
      if (/model agreement|submit the prompt\s*['‘"]agree['’"]/i.test(text)) {
        const headers = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
          ...(config.headers ?? {}),
        };
        const runUrl = config.baseUrl.endsWith("/v1")
          ? `${config.baseUrl.slice(0, -3)}/run/${model}`
          : null;
        if (runUrl) {
          await fetch(runUrl, {
            method: "POST",
            headers,
            body: JSON.stringify({ prompt: "agree" }),
            signal,
          }).catch(() => undefined);
        }
        await post({
          model,
          messages: [{ role: "user", content: "agree" }],
          max_tokens: 16,
        }).catch(() => undefined);
        response = await post(body);
      }
    }

    // Some gateways reject `response_format` outright (or on vision calls),
    // Groq fails strict JSON-mode validation (`json_validate_failed`) on LaTeX
    // backslashes, or gateways like Cohere reject `top_p` / `temperature`.
    // Ask again plainly; `parseJson` validates the JSON object.
    if (response.status === 400 || response.status === 422) {
      const text = await response.clone().text().catch(() => "");
      if (
        /response_format|json_object|json_schema|json mode|failed to validate json|json_validate_failed|structured|not supported.*(image|vision)|vision.*not supported|\btop_p\b|\btemperature\b/i.test(
          text,
        )
      ) {
        const plain: Record<string, unknown> = { ...body };
        delete plain.response_format;
        if (/\btop_p\b/i.test(text)) delete plain.top_p;
        if (/\btemperature\b/i.test(text)) delete plain.temperature;
        response = await post(plain);
      }
    }

    const raw = await response.text().catch(() => "");
    let json: unknown = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }

    if (!response.ok) {
      throw new ProviderError(
        `${config.label} ${model}: ${response.status} ${errorMessage(json, raw.slice(0, 200))}`.trim(),
        response.status,
        parseHeaderDelayMs(response.headers),
      );
    }

    if (!json) {
      throw new ProviderError(
        `${config.label} ${model}: non-JSON ${response.status} (${raw.replace(/\s+/g, " ").slice(0, 180) || "empty body"})`,
        502,
      );
    }

    const content = extractChoiceText(json);
    if (typeof content !== "string" || !content.trim()) {
      const finish = (json as ChatResponse | null)?.choices?.[0]?.finish_reason;
      const snippet = raw.replace(/\s+/g, " ").slice(0, 180);
      throw new ProviderError(
        `${config.label} ${model}: empty response${finish ? ` (${finish})` : ""} ${snippet ? `— ${snippet}` : ""}`.trim(),
        502,
      );
    }
    return content;
  }, args.deadlineAt);
}
