import { NextResponse } from "next/server";
import { Type } from "@google/genai";
import { authenticateRequest } from "@/lib/supabase/server";
import { GeminiBusyError, generateJson } from "@/lib/gemini";

export const runtime = "nodejs";
export const maxDuration = 300;

const BATCH_LIMIT = 12;

interface Incoming {
  id: string;
  type: "MCQ" | "NUMERICAL";
  statement_latex: string;
  options_json?: Record<string, string>;
  correct_answer?: string;
}

interface Polished {
  id: string;
  statement_latex: string;
  options: { A?: string; B?: string; C?: string; D?: string } | null;
  notes: string;
}

const POLISH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          statement_latex: { type: Type.STRING },
          options: {
            type: Type.OBJECT,
            nullable: true,
            properties: {
              A: { type: Type.STRING, nullable: true },
              B: { type: Type.STRING, nullable: true },
              C: { type: Type.STRING, nullable: true },
              D: { type: Type.STRING, nullable: true },
            },
          },
          notes: { type: Type.STRING },
        },
        required: ["id", "statement_latex", "notes"],
        propertyOrdering: ["id", "statement_latex", "options", "notes"],
      },
    },
  },
  required: ["items"],
} as const;

const INSTRUCTIONS = `You are a careful formatting editor for JEE Main physics/chemistry/maths questions that were transcribed from a PDF by another AI.

You receive a JSON array of questions. Return the SAME array, same ids, same order, same count — each item rewritten for presentation only.

WHAT YOU MAY FIX
- LaTeX syntax: balance every $...$ / $$...$$, close every \\\\frac{}, \\\\sqrt{}, \\\\left( \\\\right), escape commands correctly, use only KaTeX-supported commands.
- Turn broken OCR spacing into normal prose: "1 . 5 m" -> "1.5 m", "5 0" -> "50" when the digits obviously form one number, doubled spaces, stray line breaks and hyphenation inside a word.
- Move units/quantities into readable form, e.g. "is equal to 3 \\\\times 10 ^ 8 m s ^ { - 1 }" -> "$3 \\\\times 10^{8}\\\\ \\\\mathrm{m\\\\,s^{-1}}$".
- Normalise option text so each of A-D is a clean value/expression; strip a leading "(A)"/"1)" label if it was copied into the option.
- Remove leftover page chrome that the extractor missed: "Open solution", "ExamGOAL", "PYQ PDF", QR/website lines, question numbers like "Q12.".

WHAT YOU MUST NOT DO
- Never change a number, unit, sign, exponent, chemical formula, option value or the meaning of a question. If a symbol is unreadable, keep it as-is and say so in "notes".
- Never invent an option that is not present, never reorder A-D, never merge or split questions, never answer the question.
- Never drop an item. If an item needs no change, return it unchanged with empty "notes".

"notes" = one short English sentence listing what you fixed, or "" when the text was already clean.`.trim();

/**
 * The digits of a question, in order. A formatting pass may re-punctuate ("1 . 5" -> "1.5",
 * "3 \\times 10 ^ 8" -> "3 \\times 10^{8}") but it may never add, drop or change a digit —
 * that is the line between "tidied up" and "a different question".
 */
function digitSequence(text: string): string {
  return (text.match(/\d/g) ?? []).join("");
}

function sameNumbers(before: string, after: string): boolean {
  return digitSequence(before) === digitSequence(after);
}

function flatten(item: Incoming): string {
  const opts = Object.entries(item.options_json ?? {})
    .map(([k, v]) => `${k}. ${v}`)
    .join(" ");
  return [item.statement_latex, opts, item.correct_answer ?? ""].join(" ");
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!auth.isAdmin) return NextResponse.json({ error: "Admin privileges required." }, { status: 403 });

  if (!process.env.GEMINI_API_KEY) {
    return NextResponse.json({ error: "GEMINI_API_KEY is not configured on the server." }, { status: 503 });
  }

  let body: { questions?: Incoming[] };
  try {
    body = (await request.json()) as { questions?: Incoming[] };
  } catch {
    return NextResponse.json({ error: "Expected JSON body." }, { status: 400 });
  }

  const questions = Array.isArray(body.questions) ? body.questions : [];
  if (!questions.length) return NextResponse.json({ error: "No questions supplied." }, { status: 400 });
  if (questions.length > BATCH_LIMIT) {
    return NextResponse.json({ error: `At most ${BATCH_LIMIT} questions per call.` }, { status: 400 });
  }

  const payload = questions.map((q) => ({
    id: q.id,
    type: q.type,
    statement_latex: q.statement_latex,
    options: q.options_json ?? null,
  }));

  try {
    const result = await generateJson<{ items?: Polished[] }>({
      parts: [{ text: `${INSTRUCTIONS}\n\nQUESTIONS (JSON):\n${JSON.stringify(payload)}` }],
      schema: POLISH_SCHEMA,
      temperature: 0,
      topP: 0.9,
      maxOutputTokens: 32768,
    });

    const returned = Array.isArray(result.data?.items) ? result.data.items : [];
    const byId = new Map(questions.map((q) => [q.id, q]));
    const items = returned
      .map((raw) => {
        const original = byId.get(raw.id);
        if (!original || typeof raw.statement_latex !== "string" || !raw.statement_latex.trim()) return null;

        // A formatting pass is only kept when every number survives it. Anything else is a
        // rewrite, and a rewritten question is exactly what we refuse to publish.
        const safe = sameNumbers(flatten(original), flatten({ ...original, statement_latex: raw.statement_latex, options_json: raw.options ?? {} }));
        if (!safe) {
          return {
            id: original.id,
            changed: false,
            statement_latex: original.statement_latex,
            options_json: original.options_json ?? {},
            notes: "formatting pass would have changed a number — kept the original",
          };
        }

        const options = raw.options ?? {};
        const options_json: Record<string, string> = { ...(original.options_json ?? {}) };
        for (const key of ["A", "B", "C", "D"] as const) {
          const value = (options[key] ?? "").trim();
          if (value) options_json[key] = value;
        }
        const changed =
          raw.statement_latex.trim() !== original.statement_latex.trim() ||
          Object.entries(options_json).some(([k, v]) => (original.options_json ?? {})[k] !== v);
        return {
          id: original.id,
          changed,
          statement_latex: raw.statement_latex.trim(),
          options_json,
          notes: (raw.notes ?? "").trim(),
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    return NextResponse.json({
      items,
      model: result.model,
      count: items.length,
      requested: questions.length,
      finishReason: result.finishReason ?? null,
      warnings:
        items.length < questions.length
          ? [`The formatter returned ${items.length} of ${questions.length} questions — run it again for the rest.`]
          : [],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Formatting failed.";
    const status =
      error instanceof GeminiBusyError ? 503 : /api key|permission|unauthor|GEMINI_API_KEY/i.test(message) ? 401 : 502;
    return NextResponse.json({ error: message, retryable: status === 503 }, { status });
  }
}
