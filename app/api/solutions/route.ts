import { NextResponse } from "next/server";
import { Type } from "@google/genai";
import { authenticateRequest } from "@/lib/supabase/server";
import { GeminiBusyError, generateJson } from "@/lib/gemini";
import { answerMatches, normalizeAnswer } from "@/lib/scoring";
import { digitSequence, latexProblem } from "@/lib/solution-latex";
import { signSolution } from "@/lib/solution-signature";
import type { QuestionType } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 120;

const MAX_PER_CALL = 3;

interface SourceQuestion {
  id: string;
  type: QuestionType;
  subject: string;
  chapter: string;
  statement_latex: string;
  options_json: Record<string, string> | null;
  correct_answer: string;
  solution_latex: string | null;
  solution_status: string | null;
}

export interface GeneratedSolution {
  id: string;
  /** cached = a stored solution (official or confirmed by a student). */
  status: "cached" | "ai_verified" | "unavailable";
  solution_latex: string;
  note: string;
  /** True when the stored text is the official solution — nothing to vote on. */
  official?: boolean;
  /** Set on freshly written text so the student's "correct" click can store it. */
  signature?: string;
  /** A stored, non-official solution that a student has confirmed. */
  confirmed?: boolean;
  /** What this student said about the stored solution last time, if anything. */
  your_verdict?: "correct" | "wrong";
}

const SOLUTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    solution_latex: { type: Type.STRING },
    final_answer: { type: Type.STRING },
  },
  required: ["solution_latex", "final_answer"],
  propertyOrdering: ["solution_latex", "final_answer"],
} as const;

const JUDGE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    same_answer: { type: Type.BOOLEAN },
    reason: { type: Type.STRING },
  },
  required: ["same_answer", "reason"],
  propertyOrdering: ["same_answer", "reason"],
} as const;

const FORMAT_RULES = `OUTPUT FORMAT — the app renders your text with KaTeX, so it must be valid LaTeX and nothing else:
- Inline maths in single $...$, display maths in $$...$$ on its own line.
- KaTeX-supported commands only: \\frac{}{}, \\sqrt{}, \\times, \\rightarrow, \\mathrm{...}, \\begin{aligned}...\\end{aligned}. Never \\begin{align}, never \\ce{...}, never \\over, never \\label or \\tag.
- No Markdown (no #, **, backticks, tables, bullet lists with -), no HTML, no images.
- Plain sentences outside the $ signs. Units in \\mathrm{...} inside maths.
- Never mention that you are an AI, never hedge, never ask a question.`;

function describe(q: SourceQuestion): string {
  const options = q.options_json
    ? Object.entries(q.options_json)
        .filter(([, value]) => value && value.trim())
        .map(([key, value]) => `(${key}) ${value}`)
        .join("\n")
    : "";
  return [
    `Subject: ${q.subject}`,
    `Chapter: ${q.chapter}`,
    `Type: ${q.type === "MCQ" ? "single-correct MCQ with options A-D" : "numerical-value question (no options)"}`,
    `Question:\n${q.statement_latex}`,
    options ? `Options:\n${options}` : "",
    `Official answer key: ${q.correct_answer}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function solvePrompt(q: SourceQuestion, previous?: { answer: string; wanted: string }): string {
  const correction = previous
    ? `\n\nYOUR PREVIOUS ATTEMPT WAS WRONG. It ended at "${previous.answer}" but the printed answer key says "${previous.wanted}". Re-derive the solution carefully and make sure the arithmetic, signs and units really produce "${previous.wanted}". Do not simply restate the key — show the working that reaches it.`
    : "";
  return `You are a JEE Main physics/chemistry/mathematics teacher writing the model solution that appears under a solved question.

${describe(q)}

Write a complete step-by-step solution:
1. Name the concept in one short sentence, then show the standard formula you will use.
2. Substitute the numbers/symbols and simplify, one line at a time. Every display equation on its own $$...$$ line.
3. Finish with a final line beginning "Therefore" that states the answer exactly as the key does.

"final_answer" must be the bare answer you reached: for an MCQ the single letter A, B, C or D; for a numerical question the number only (no unit, no text). It must equal the official answer key value.

${FORMAT_RULES}${correction}

Return JSON only: {"solution_latex": "...", "final_answer": "..."}.`;
}

function repairPrompt(q: SourceQuestion, draft: string): string {
  return `You are a LaTeX proof-reader. Rewrite the solution below so it renders perfectly in KaTeX, without changing a single number, sign, symbol or conclusion.

${describe(q)}

SOLUTION TO REPAIR:
${draft}

Fix only: unbalanced $ delimiters, invalid or unsupported LaTeX commands (\\ce, \\begin{align}, \\over, \\tag, \\label, \\text with math), leftover Markdown (#, **, backticks, "- " bullets), broken spacing and stray whitespace. Never add, remove or alter a number, and never change the final answer.

${FORMAT_RULES}

Return JSON only: {"solution_latex": "...", "final_answer": "<the same final answer>"}.`;
}

function answerAgrees(
  q: SourceQuestion,
  finalAnswer: string,
): boolean {
  const generated = (finalAnswer ?? "").trim();
  if (!generated) return false;
  const key = (q.correct_answer ?? "").trim();
  if (!key) return false;

  if (q.type === "MCQ") {
    const letter = normalizeAnswer(generated).replace(/[^A-D]/g, "").slice(0, 1);
    if (!letter) return false;
    return letter === normalizeAnswer(key).replace(/[^A-D]/g, "").slice(0, 1);
  }

  if (answerMatches(generated, key)) return true;
  // 1 % tolerance for numerical answers written in different precision.
  const a = Number(generated.replace(/[^0-9eE+\-.]/g, ""));
  const b = Number(key.replace(/[^0-9eE+\-.]/g, ""));
  if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) {
    return Math.abs(a - b) <= Math.max(Math.abs(b) * 0.01, 1e-3);
  }
  return false;
}

async function judgeEquivalence(q: SourceQuestion, generated: string): Promise<boolean> {
  try {
    const result = await generateJson<{ same_answer: boolean }>({
      parts: [
        {
          text: `Two answers to the same ${q.type === "MCQ" ? "multiple-choice" : "numerical"} JEE Main question.

Official answer key: ${q.correct_answer}
Answer produced by a model: ${generated}

Are these the same answer, allowing for equivalent written forms (0.5 vs 1/2, 2√3 vs 3.464, "B" vs "option B", -2 vs −2, scientific notation, trailing zeros)? Ignore units and formatting. Answer true only if a student giving the second would be marked correct.`,
        },
      ],
      schema: JUDGE_SCHEMA,
      temperature: 0,
      topP: 0.8,
      maxOutputTokens: 512,
    });
    return Boolean(result.data?.same_answer);
  } catch {
    return false;
  }
}

/** One generation attempt, with a repair pass if the LaTeX would not render. */
async function writeSolution(
  q: SourceQuestion,
  previous?: { answer: string; wanted: string },
): Promise<{ latex: string; finalAnswer: string } | null> {
  const first = await generateJson<{ solution_latex: string; final_answer: string }>({
    parts: [{ text: solvePrompt(q, previous) }],
    schema: SOLUTION_SCHEMA,
    temperature: 0.15,
    topP: 0.95,
    maxOutputTokens: 4096,
  });

  let latex = (first.data?.solution_latex ?? "").trim();
  let finalAnswer = (first.data?.final_answer ?? "").trim();
  if (!latex) return null;

  if (latexProblem(latex)) {
    try {
      const repaired = await generateJson<{ solution_latex: string; final_answer: string }>({
        parts: [{ text: repairPrompt(q, latex) }],
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.8,
        maxOutputTokens: 4096,
      });
      const candidate = (repaired.data?.solution_latex ?? "").trim();
      // Only accept the repair when it renders and preserves every digit.
      if (candidate && !latexProblem(candidate) && digitSequence(candidate) === digitSequence(latex)) {
        latex = candidate;
        finalAnswer = (repaired.data?.final_answer ?? finalAnswer).trim() || finalAnswer;
      }
    } catch {
      /* keep the original draft; the caller decides whether to show it */
    }
  }

  return { latex, finalAnswer };
}

async function buildSolution(q: SourceQuestion): Promise<GeneratedSolution> {
  const cached = (q.solution_latex ?? "").trim();
  if (cached && (q.solution_status ?? "none") !== "none") {
    return {
      id: q.id,
      status: "cached",
      solution_latex: cached,
      note: "",
      official: q.solution_status === "official",
      confirmed: q.solution_status === "ai_confirmed",
    };
  }

  let draft = await writeSolution(q);
  if (!draft) {
    return { id: q.id, status: "unavailable", solution_latex: "", note: "The solution writer returned nothing." };
  }

  let verified = answerAgrees(q, draft.finalAnswer);
  if (!verified) verified = await judgeEquivalence(q, draft.finalAnswer);

  // One corrective attempt: tell the model what the printed key says and make it redo the work.
  if (!verified) {
    const retry = await writeSolution(q, { answer: draft.finalAnswer, wanted: q.correct_answer });
    if (retry) {
      draft = retry;
      verified = answerAgrees(q, draft.finalAnswer);
      if (!verified) verified = await judgeEquivalence(q, draft.finalAnswer);
    }
  }

  if (!verified) {
    // Never show a worked solution that contradicts the printed key.
    return {
      id: q.id,
      status: "unavailable",
      solution_latex: "",
      note: `The written solution did not end at the official answer (${q.correct_answer}), so it was withheld. The answer key above is correct.`,
    };
  }

  // A solution that would not render cleanly is withheld too — a broken formula
  // on screen is worse than "no worked solution".
  const problem = latexProblem(draft.latex);
  if (problem) {
    return {
      id: q.id,
      status: "unavailable",
      solution_latex: "",
      note: "The written solution could not be formatted cleanly, so it was withheld. The answer key above is correct.",
    };
  }

  return { id: q.id, status: "ai_verified", solution_latex: draft.latex, note: "" };
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: { ids?: string[] };
  try {
    body = (await request.json()) as { ids?: string[] };
  } catch {
    return NextResponse.json({ error: "Expected JSON body." }, { status: 400 });
  }

  const ids = Array.from(new Set((Array.isArray(body.ids) ? body.ids : []).filter((id) => typeof id === "string" && id.trim())));
  if (!ids.length) return NextResponse.json({ error: "No question ids supplied." }, { status: 400 });
  if (ids.length > MAX_PER_CALL) {
    return NextResponse.json({ error: `Ask for at most ${MAX_PER_CALL} solutions at a time.` }, { status: 400 });
  }

  const { data, error } = await auth.client
    .from("questions")
    .select("id,type,subject,chapter,statement_latex,options_json,correct_answer,solution_latex,solution_status")
    .in("id", ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = (data ?? []) as SourceQuestion[];
  if (!rows.length) return NextResponse.json({ error: "Those questions no longer exist." }, { status: 404 });

  const secret = process.env.SOLUTION_TOKEN_SECRET;
  const items: GeneratedSolution[] = [];

  try {
    for (const q of rows) {
      const result = await buildSolution(q);

      // Keep the verified solution. Storing it here is what stops a reopened
      // question from writing a brand-new solution: the next reader is served
      // this text (status 'ai_unverified' until someone confirms it), and the
      // only thing that removes it is "not correct" outnumbering "correct".
      if (result.status === "ai_verified" && secret) {
        const { data: storeOutcome, error: storeError } = await auth.client.rpc("store_solution_draft", {
          p_id: q.id,
          p_solution: result.solution_latex,
          p_token: secret,
        });
        const outcome = String(storeOutcome ?? "");
        if (!storeError && (outcome === "stored" || outcome === "exists")) {
          result.status = "cached";
          result.official = false;
          result.confirmed = false;
        } else if (!storeError && outcome === "conflict") {
          // Another reader stored a different solution while this one was being
          // written. Show theirs so two students never read two different texts.
          const { data: current } = await auth.client
            .from("questions")
            .select("solution_latex,solution_status")
            .eq("id", q.id)
            .maybeSingle();
          const text = String(current?.solution_latex ?? "").trim();
          if (text) {
            result.status = "cached";
            result.solution_latex = text;
            result.official = current?.solution_status === "official";
            result.confirmed = current?.solution_status === "ai_confirmed";
          }
        } else {
          // Storage unavailable: fall back to the signed-draft flow so a student
          // can still confirm what we wrote.
          result.signature = signSolution(q.id, result.solution_latex, secret);
        }
      }

      items.push(result);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "The solution service failed.";
    const status =
      error instanceof GeminiBusyError ? 503 : /api key|permission|unauthor|GEMINI_API_KEY/i.test(message) ? 401 : 502;
    // Partial results are still useful: hand back whatever was written before the failure.
    return NextResponse.json({ items, error: message, retryable: status === 503 }, { status });
  }

  // Stored solutions carry this student's earlier verdict, so the panel can show
  // what they said last time instead of pretending it is a fresh question.
  const storedIds = items.filter((item) => item.status === "cached" && !item.official).map((item) => item.id);
  if (storedIds.length) {
    const { data: votes } = await auth.client
      .from("solution_votes")
      .select("question_id,verdict")
      .in("question_id", storedIds)
      .eq("user_id", auth.userId);
    const byId = new Map((votes ?? []).map((row) => [row.question_id as string, row.verdict as "correct" | "wrong"]));
    if (byId.size) {
      for (const item of items) {
        const verdict = byId.get(item.id);
        if (verdict) item.your_verdict = verdict;
      }
    }
  }

  return NextResponse.json({ items, count: items.length });
}
