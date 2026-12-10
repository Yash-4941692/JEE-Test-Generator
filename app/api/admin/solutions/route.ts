import { NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { authenticateRequest } from "@/lib/supabase/server";
import type { SolutionStatus } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const BATCH_LIMIT = 10;

interface Incoming {
  id: string;
  subject: string;
  chapter?: string;
  type: "MCQ" | "NUMERICAL";
  statement_latex: string;
  options_json?: Record<string, string>;
  correct_answer: string;
}

interface SolutionDraft {
  id: string;
  solution_latex: string;
  final_answer: string;
}

interface Verdict {
  id: string;
  status: SolutionStatus;
  note: string;
}

const SOLUTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    solutions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          solution_latex: { type: Type.STRING },
          final_answer: { type: Type.STRING },
        },
        required: ["id", "solution_latex", "final_answer"],
        propertyOrdering: ["id", "solution_latex", "final_answer"],
      },
    },
  },
  required: ["solutions"],
} as const;

const VERDICT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    verdicts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          equivalent: { type: Type.BOOLEAN },
          reason: { type: Type.STRING },
        },
        required: ["id", "equivalent", "reason"],
        propertyOrdering: ["id", "equivalent", "reason"],
      },
    },
  },
  required: ["verdicts"],
} as const;

function solutionPrompt(items: Incoming[]): string {
  const blocks = items
    .map((q, i) => {
      const options =
        q.type === "MCQ" && q.options_json
          ? "\n   Options: " +
            (["A", "B", "C", "D"] as const)
              .filter((k) => q.options_json?.[k])
              .map((k) => `${k}) ${q.options_json?.[k]}`)
              .join("   ")
          : "";
      return `### Q${i + 1} · id=${q.id} · ${q.subject}${q.chapter ? ` · ${q.chapter}` : ""} · ${q.type}
   Question: ${q.statement_latex}${options}
   OFFICIAL ANSWER KEY: ${q.correct_answer}`;
    })
    .join("\n\n");

  return `You are an expert JEE Main (India) subject teacher writing the worked solution that students will read.

For every question below, write ONE complete solution that a JEE aspirant can follow without any other material.

RULES
1. Start from the given data, state the physics/chemistry/maths principle used, then show every algebraic step. Do not skip steps that a Class 12 student would need.
2. All maths must be LaTeX that KaTeX supports: inline $...$, display $$...$$. Escape backslashes correctly for JSON. Never use Markdown, HTML or unicode maths.
3. For MCQ: derive the result, compare with the options, and end by naming the correct option letter (A/B/C/D).
4. For NUMERICAL: compute the exact value (supporting calculation shown). Respect the question's rounding instruction.
5. The OFFICIAL ANSWER KEY is authoritative. Your derivation must be internally consistent and must agree with it. If your first attempt disagrees, find and fix the error in your own reasoning — do not simply restate the key.
6. If, after a genuine effort, the key appears wrong or the question is defective, write the correct derivation anyway and put your honest result in final_answer (a mismatch is flagged for the human admin; never fake agreement).
7. final_answer must be machine-comparable:
   - MCQ → exactly one capital letter, e.g. "B"
   - NUMERICAL → just the number, e.g. "42" or "0.125" or "1/3". No units, no text, no LaTeX.
8. Keep each solution under ~180 words. Do not restate the question, do not add headings, do not mention "the answer key".
9. Return one entry per id, in the same order. Never drop or invent an id.

QUESTIONS

${blocks}`;
}

function verdictPrompt(rows: { q: Incoming; solution: SolutionDraft }[]): string {
  const blocks = rows
    .map(
      ({ q, solution }) => `### id=${q.id}
   Question: ${q.statement_latex}
   Options: ${q.options_json ? JSON.stringify(q.options_json) : "(numerical)"}
   Official answer key: ${q.correct_answer}
   AI solution's final answer: ${solution.final_answer}
   AI solution (for context): ${solution.solution_latex.slice(0, 1200)}`,
    )
    .join("\n\n");

  return `You are a strict exam answer verifier. For each item decide whether the AI solution's final answer is mathematically the SAME as the official answer key — allowing for equivalent forms (0.5 = 1/2, 2\\sqrt{3} = 3.464, g = 9.8 vs 10 if the question says so, option letter vs option value).

Rules:
- equivalent = true only if a student answering with the AI value would be marked correct by NTA.
- If the option letter is right but the value is miscomputed, equivalent = true only when the letter matches the key.
- If they genuinely differ, equivalent = false and say briefly why.
- reason: at most 20 words, no LaTeX.

ITEMS

${blocks}`;
}

function parseNumberLike(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, "").replace(/\\times/g, "*");
  const fraction = cleaned.match(/^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/);
  if (fraction) {
    const denominator = Number(fraction[2]);
    if (denominator !== 0) return Number(fraction[1]) / denominator;
  }
  const match = cleaned.match(/-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/);
  if (!match) return null;
  return Number(match[0]);
}

/** Cheap, deterministic agreement check before spending a second model call. */
function agreesWithKey(q: Incoming, finalAnswer: string): boolean {
  const key = (q.correct_answer ?? "").trim();
  const got = (finalAnswer ?? "").trim();
  if (!key || !got) return false;

  if (q.type === "MCQ") {
    const keyLetter = (key.toUpperCase().match(/\b([ABCD])\b/) ??
      key.toUpperCase().match(/[ABCD]/) ??
      [])[0];
    const gotLetter = (got.toUpperCase().match(/\b([ABCD])\b/) ?? got.toUpperCase().match(/[ABCD]/) ?? [])[0];
    if (keyLetter && gotLetter) return keyLetter === gotLetter;
  }

  const keyNumber = parseNumberLike(key);
  const gotNumber = parseNumberLike(got);
  if (keyNumber !== null && gotNumber !== null) {
    const tolerance = Math.max(1e-3, Math.abs(keyNumber) * 0.01);
    return Math.abs(keyNumber - gotNumber) <= tolerance;
  }

  return key.toLowerCase().replace(/\s+/g, "") === got.toLowerCase().replace(/\s+/g, "");
}

function describe(q: Incoming): string {
  const options =
    q.type === "MCQ" && q.options_json
      ? "\n" +
        (["A", "B", "C", "D"] as const)
          .filter((k) => q.options_json?.[k])
          .map((k) => `${k}) ${q.options_json?.[k]}`)
          .join("\n")
      : "";
  return `Question: ${q.statement_latex}${options}\nOfficial key: ${q.correct_answer}`;
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!auth.isAdmin) return NextResponse.json({ error: "Admin privileges required." }, { status: 403 });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is not configured on the server, so solutions cannot be generated." },
      { status: 503 },
    );
  }

  let body: { questions?: Incoming[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const incoming = (Array.isArray(body.questions) ? body.questions : []).filter(
    (q) => q && typeof q.id === "string" && typeof q.statement_latex === "string" && q.statement_latex.trim().length > 0,
  );
  if (!incoming.length) return NextResponse.json({ error: "No questions supplied." }, { status: 400 });
  if (incoming.length > BATCH_LIMIT) {
    return NextResponse.json(
      { error: `Send at most ${BATCH_LIMIT} questions per request (chunk larger batches in the browser).` },
      { status: 413 },
    );
  }
  const withoutKey = incoming.filter((q) => !String(q.correct_answer ?? "").trim());
  if (withoutKey.length) {
    return NextResponse.json(
      {
        error: `${withoutKey.length} question(s) have no official answer. Fill the answer key first — solutions are always verified against it.`,
      },
      { status: 422 },
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

  let drafts: SolutionDraft[] = [];
  try {
    const response = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts: [{ text: solutionPrompt(incoming) }] }],
      config: {
        responseMimeType: "application/json",
        responseSchema: SOLUTION_SCHEMA,
        temperature: 0.2,
        topP: 0.95,
        maxOutputTokens: 32768,
      },
    });
    const parsed = JSON.parse(response.text ?? "{}") as { solutions?: SolutionDraft[] };
    drafts = Array.isArray(parsed.solutions) ? parsed.solutions : [];
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gemini solution generation failed.";
    const status = /api key|permission|unauthor/i.test(message) ? 401 : 502;
    return NextResponse.json({ error: message }, { status });
  }

  const byId = new Map(drafts.map((d) => [String(d.id).trim(), d]));
  const results: Array<{
    id: string;
    solution_latex: string;
    final_answer: string;
    status: SolutionStatus;
    note: string;
  }> = [];
  const needsJudge: { q: Incoming; solution: SolutionDraft }[] = [];

  for (const q of incoming) {
    const draft = byId.get(q.id);
    if (!draft || !draft.solution_latex?.trim()) {
      results.push({
        id: q.id,
        solution_latex: "",
        final_answer: "",
        status: "ai_unverified",
        note: "The model returned no solution for this question — retry or write it manually.",
      });
      continue;
    }
    if (agreesWithKey(q, draft.final_answer)) {
      results.push({
        id: q.id,
        solution_latex: draft.solution_latex,
        final_answer: draft.final_answer,
        status: "ai_verified",
        note: `Final answer matches the key (${q.correct_answer}).`,
      });
    } else {
      needsJudge.push({ q, solution: draft });
    }
  }

  if (needsJudge.length) {
    let verdicts: (Verdict & { reason?: string })[] = [];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: verdictPrompt(needsJudge) }] }],
        config: {
          responseMimeType: "application/json",
          responseSchema: VERDICT_SCHEMA,
          temperature: 0,
          topP: 0.9,
          maxOutputTokens: 8192,
        },
      });
      const parsed = JSON.parse(response.text ?? "{}") as {
        verdicts?: { id: string; equivalent: boolean; reason: string }[];
      };
      verdicts = (parsed.verdicts ?? []).map((v) => ({
        id: String(v.id).trim(),
        status: v.equivalent ? "ai_verified" : "ai_mismatch",
        note: v.reason ?? "",
      }));
    } catch {
      verdicts = [];
    }

    const verdictById = new Map(verdicts.map((v) => [v.id, v]));
    for (const { q, solution } of needsJudge) {
      const verdict = verdictById.get(q.id);
      // Unknown key forms ("2√3" vs "3.46") are decided by the judge; if the judge
      // failed we stay honest and mark the solution unverified instead of guessing.
      const status: SolutionStatus = verdict ? verdict.status : "ai_unverified";
      results.push({
        id: q.id,
        solution_latex: solution.solution_latex,
        final_answer: solution.final_answer,
        status,
        note:
          status === "ai_verified"
            ? `Equivalent to the key (${q.correct_answer}) — ${verdict?.note || "equivalent form"}.`
            : status === "ai_mismatch"
              ? `Solution ends at “${solution.final_answer}” but the key says “${q.correct_answer}”. ${verdict?.note ?? ""}`.trim()
              : `Could not verify “${solution.final_answer}” against the key “${q.correct_answer}”. Check manually.`,
      });
    }
  }

  const order = new Map(incoming.map((q, i) => [q.id, i]));
  results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  const verified = results.filter((r) => r.status === "ai_verified").length;
  const mismatches = results.filter((r) => r.status === "ai_mismatch").length;
  const unverified = results.filter((r) => r.status === "ai_unverified").length;

  return NextResponse.json({
    results,
    model,
    counts: { verified, mismatches, unverified, total: results.length },
    sample: incoming.length === 1 ? describe(incoming[0]) : undefined,
  });
}
