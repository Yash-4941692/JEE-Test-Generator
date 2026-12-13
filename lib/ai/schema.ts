/**
 * The output contract, shared by every provider.
 *
 * Gemini can be handed a real JSON schema (`responseSchema`) and will honour
 * it. The OpenAI-compatible providers (Groq, Cerebras, OpenRouter, Mistral,
 * Together, DeepSeek…) cannot be given an arbitrary schema by every gateway, so
 * they get the same contract written out in words plus `response_format:
 * json_object`, and the answer is checked here before anyone downstream sees it.
 *
 * One contract, two ways of saying it — which is what stops "the backup model
 * returns something slightly different" from becoming a rendering bug.
 */

export type JsonSchema = Record<string, unknown>;

/** Gemini's schema nodes carry `type: "OBJECT" | "STRING" | …`. */
function typeName(node: unknown): string {
  if (!node || typeof node !== "object") return "any";
  const type = (node as { type?: unknown }).type;
  return typeof type === "string" ? type.toLowerCase() : "any";
}

function requiredKeys(schema: JsonSchema): string[] {
  const required = schema.required;
  return Array.isArray(required) ? required.filter((k): k is string => typeof k === "string") : [];
}

/** The contract as an instruction a text-only model can follow. */
export function describeSchema(schema: JsonSchema): string {
  const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
  const keys = Object.keys(properties);
  const fields = keys.map((key) => `"${key}" (${typeName(properties[key])})`).join(", ");
  return [
    "OUTPUT CONTRACT — this is read by a program, not a person:",
    `- Return exactly one JSON object with these keys: ${fields}.`,
    `- Keys that must be present: ${requiredKeys(schema).join(", ") || keys.join(", ")}.`,
    "- Strings are plain JSON strings. Put LaTeX inside them as normal characters (escape backslashes as \\\\).",
    "- No prose before or after the object, no Markdown, no code fences.",
  ].join("\n");
}

/** A short, human reason when `data` does not satisfy the contract; null when it does. */
export function validateAgainstSchema(data: unknown, schema: JsonSchema): string | null {
  if (typeName(schema) === "object") {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return "expected a JSON object";
    }
    const record = data as Record<string, unknown>;
    const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;

    for (const key of requiredKeys(schema)) {
      const value = record[key];
      if (value === undefined || value === null || value === "") {
        return `missing "${key}"`;
      }
    }

    for (const [key, node] of Object.entries(properties)) {
      const value = record[key];
      if (value === undefined || value === null) continue;
      const expected = typeName(node);
      const actual =
        Array.isArray(value) ? "array" : typeof value === "object" ? "object" : typeof value;
      const ok =
        expected === "any" ||
        expected === actual ||
        (expected === "number" && actual === "number") ||
        (expected === "integer" && actual === "number" && Number.isInteger(value));
      if (!ok) return `"${key}" should be ${expected}, got ${actual}`;
      if (expected === "string" && typeof value === "string" && !value.trim()) {
        return `"${key}" is empty`;
      }
    }
    return null;
  }

  return null;
}
