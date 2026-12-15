import { Type } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateJson } from "./ai";
import { answerMatches, isBonusAnswer, normalizeAnswer } from "./scoring";
import { cleanSolutionText, digitSequence, solutionMarkupProblem } from "./solution-latex";
import { signSolution } from "./solution-signature";
import type { QuestionType } from "./types";
import { createAdminClient } from "./supabase/admin";

/**
 * Writing one worked solution.
 *
 * This lives outside the route because two callers need exactly the same
 * behaviour: `/api/solutions` (a student opening a question, or a paper export)
 * and the background pipeline (`/api/solutions/worker`). Keeping two copies is
 * how one of them ended up rewriting questions that the other had already
 * written.
 *
 * Every outcome is recorded in `solution_jobs`, which is what stops a question
 * that failed twice from being rewritten on the next click, and what the admin's
 * report counts.
 */

export interface SourceQuestion {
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
  /** cached = a stored solution (official, confirmed, or a stored draft). */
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

/** How many times the writer will fail on one question before it is left alone. */
export const MAX_ATTEMPTS = 2;

/** Solutions longer than this or leaking scratchpad chatter get tightened into exam-key form. */
export const MAX_CONCISE_CHARS = 1500;

const SCRATCHPAD_RE =
  /\b(?:wait,?\s+(?:let us|let's|no,|actually|i\s+need)|let\s+us\s+re-?evaluate|let's\s+re-?evaluate|let\s+us\s+double[- ]?check|wait\s*[—-])\b/i;

export function hasScratchpadChatter(text: string): boolean {
  return SCRATCHPAD_RE.test(text);
}

export function needsCondense(text: string, limit = MAX_CONCISE_CHARS): boolean {
  return text.length > limit || hasScratchpadChatter(text);
}

/**
 * Stored Gemini solutions can be long OR one unbroken paragraph with zero
 * line breaks, even around ~950 characters — both read poorly in the app.
 */
export function needsStoredCondense(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return trimmed.length > 900 || !trimmed.includes("\n") || hasScratchpadChatter(trimmed);
}

export function isCondensedImprovement(original: string, candidate: string): boolean {
  const trimmed = candidate.trim();
  if (trimmed.length < 20 || hasScratchpadChatter(trimmed)) return false;
  return (
    trimmed.length < original.trim().length ||
    (!original.includes("\n") && trimmed.includes("\n") && trimmed.length <= 1000)
  );
}

const FORMAT_RULES = `OUTPUT FORMAT — the app renders your text with KaTeX, so it must be valid LaTeX and nothing else:
- Inline maths in single $...$, display maths in $$...$$ on its own line.
- Every formula, however small, sits INSIDE those delimiters. Writing \\Delta U or U_{XY} in a bare sentence prints the backslash and the braces instead of the symbol — that is the single most common way a solution looks broken. If it has a letter with a subscript, or a Greek name, or an equals sign, delimit it.
- Put each step on its own newline (\\n) so it reads cleanly line-by-line, never as one giant paragraph.
- Be terse and direct like a printed coaching answer key: equations carry the work, not long English sentences.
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
  // A withdrawn question has no answer to match, and saying "the key says Bonus"
  // invites a model to invent one. Say what the paper actually did instead.
  const key = isBonusAnswer(q.correct_answer)
    ? "Official answer key: BONUS — this question was withdrawn, and its marks were awarded to every candidate. There is no correct option to match."
    : `Official answer key: ${q.correct_answer}`;
  return [
    `Subject: ${q.subject}`,
    `Chapter: ${q.chapter}`,
    `Type: ${q.type === "MCQ" ? "single-correct MCQ with options A-D" : "numerical-value question (no options)"}`,
    `Question:\n${q.statement_latex}`,
    options ? `Options:\n${options}` : "",
    key,
  ]
    .filter(Boolean)
    .join("\n");
}

function solvePrompt(q: SourceQuestion, previous?: { answer: string; wanted: string }): string {
  const correction = previous
    ? `\n\nYOUR PREVIOUS ATTEMPT WAS WRONG. It ended at "${previous.answer}" but the printed answer key says "${previous.wanted}". Re-derive the solution carefully and make sure the arithmetic, signs and units really produce "${previous.wanted}". Do not simply restate the key — show the working that reaches it.`
    : "";
  const bonus = isBonusAnswer(q.correct_answer)
    ? `\n\nTHIS IS A BONUS (WITHDRAWN) QUESTION. The paper awarded its marks to every candidate, so no option is the answer. Still write the solution the paper intended: the standard method, the numbers, and which option the working supports. End by saying plainly that the question was withdrawn and awarded to all — do not claim the key names an option.`
    : "";

  return `You are a JEE Main physics/chemistry/mathematics teacher writing a crisp answer-key solution.

${describe(q)}

Write a concise, exam-key step-by-step solution (aim for 4–8 short lines, roughly 400–900 characters — never a long essay or textbook paragraph):
1. State the concept or formula directly in one short line (no preamble, do not restate the question).
2. Substitute the given values and simplify in 2–5 compact steps, putting each key display equation $$...$$ on its own newline. Skip narrating routine algebra or arithmetic.
3. End with one short line beginning "Therefore" that states the answer exactly as the key does.

Do all scratch work before writing the JSON. Never put false starts, self-checks, or thinking out loud ("Wait", "Let us re-evaluate", "Checking") inside solution_latex.

"final_answer" must be the bare answer you reached: for an MCQ the single letter A, B, C or D; for a numerical question the number only (no unit, no text). ${isBonusAnswer(q.correct_answer) ? 'For this withdrawn question, give the letter your working supports, or BONUS if the question cannot be answered as printed.' : "It must equal the official answer key value."}

${FORMAT_RULES}${bonus}${correction}

Return JSON only: {"solution_latex": "...", "final_answer": "..."}.`;
}

function condensePrompt(q: SourceQuestion, draft: string, finalAnswer: string): string {
  const bonus = isBonusAnswer(q.correct_answer);
  const keepLine = bonus
    ? "Keep the same conclusion and note plainly that the question was withdrawn (BONUS)."
    : `Keep the exact final answer (${finalAnswer}).`;
  const jsonAnswer = bonus ? "<option letter or BONUS>" : finalAnswer;

  return `You are a JEE Main answer-key editor. Condense the draft solution below into a crisp, exam-key derivation (4–8 short lines, roughly 400–900 characters).

${describe(q)}

WHAT TO FIX:
- Cut redundant prose, repeated formulas, restated question text, and any scratchpad thoughts ("Wait", "Let us re-evaluate", "Checking").
- Keep only the direct, clean path: core formula, key substitutions, simplified result, and final "Therefore" line.
- Put each step on its own newline (\\n) with display equations $$...$$ on their own lines.
- ${keepLine}

DRAFT TO CONDENSE:
${draft}

${FORMAT_RULES}

Return JSON only: {"solution_latex": "...", "final_answer": "${jsonAnswer}"}.`;
}

function repairPrompt(q: SourceQuestion, draft: string, problem: string): string {
  return `You are a LaTeX proof-reader. Rewrite the solution below so it renders perfectly in KaTeX, without changing a single number, sign, symbol or conclusion.

${describe(q)}

THE RENDERER FAILED ON THE DRAFT BELOW with this error:
${problem}

SOLUTION TO REPAIR:
${draft}

Rewrite the whole solution. Keep every step and every number exactly as it is; change only how the maths is written so it renders. Prefer simple constructions: \\frac{}{}, \\sqrt{}, plain _ and ^ subscripts, \\begin{aligned} with \\\\ line breaks, \\mathrm{} for units. Never use \\ce, \\begin{align}, \\over, \\tag, \\label, \\begin{equation}, or \\text containing maths. No Markdown.

${FORMAT_RULES}

Return JSON only: {"solution_latex": "...", "final_answer": "<the same final answer>"}.`;
}

function answerAgrees(q: SourceQuestion, finalAnswer: string): boolean {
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
      prompt: `Two answers to the same ${q.type === "MCQ" ? "multiple-choice" : "numerical"} JEE Main question.

Official answer key: ${q.correct_answer}
Answer produced by a model: ${generated}

Are these the same answer, allowing for equivalent written forms (0.5 vs 1/2, 2√3 vs 3.464, "B" vs "option B", -2 vs −2, scientific notation, trailing zeros)? Ignore units and formatting. Answer true only if a student giving the second would be marked correct.`,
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

/**
 * One generation attempt, then up to two model repairs of anything KaTeX refuses.
 *
 * The provider and model travel back with the text: the owner reads the bank to
 * see how each vendor writes, and "which model wrote this one" is the whole
 * question. A repair may be answered by a different model, so the pair follows
 * the text that is actually kept.
 */
async function writeDraft(
  q: SourceQuestion,
  previous?: { answer: string; wanted: string },
): Promise<{ latex: string; finalAnswer: string; provider: string; model: string } | null> {
  const first = await generateJson<{ solution_latex: string; final_answer: string }>({
    prompt: solvePrompt(q, previous),
    schema: SOLUTION_SCHEMA,
    temperature: 0.15,
    topP: 0.95,
    // 4096 is a tight ceiling now that two of the four providers answer with a
    // reasoning model (Groq's GPT-OSS, Gemini's Flash): thinking counts toward
    // the same budget, and a truncated answer is a JSON error rather than a
    // short solution. The ceiling costs nothing unless it is used.
    maxOutputTokens: 8192,
  });

  let latex = cleanSolutionText(first.data?.solution_latex ?? "");
  let finalAnswer = (first.data?.final_answer ?? "").trim();
  let writer = { provider: first.provider, model: first.model };
  if (!latex) return null;

  // If a reasoning model wrote a long wall of text or leaked scratchpad chatter,
  // tighten it into a crisp 4–8 line exam-key solution before storing.
  if (needsCondense(latex) && (isBonusAnswer(q.correct_answer) || answerAgrees(q, finalAnswer))) {
    try {
      const condensed = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: condensePrompt(q, latex, finalAnswer),
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.85,
        maxOutputTokens: 4096,
      });
      const candidate = cleanSolutionText(condensed.data?.solution_latex ?? "");
      const candidateAnswer = (condensed.data?.final_answer ?? finalAnswer).trim();
      const answerKept = isBonusAnswer(q.correct_answer) || answerAgrees(q, candidateAnswer);
      if (candidate && candidate.length < latex.length && !hasScratchpadChatter(candidate) && answerKept) {
        latex = candidate;
        finalAnswer = candidateAnswer;
        writer = { provider: condensed.provider, model: condensed.model };
      }
    } catch {
      /* keep the original draft if condensing fails */
    }
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const problem = solutionMarkupProblem(latex);
    if (!problem) break;
    try {
      const repaired = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: repairPrompt(q, latex, problem),
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.8,
        maxOutputTokens: 8192,
      });
      const candidate = cleanSolutionText(repaired.data?.solution_latex ?? "");
      // Only accept the repair when it renders and preserves every digit: a
      // proof-reader that "fixes" a sign has answered a different question.
      if (!candidate || digitSequence(candidate) !== digitSequence(latex)) break;
      latex = candidate;
      writer = { provider: repaired.provider, model: repaired.model };
    } catch {
      break;
    }
  }

  return { latex, finalAnswer, provider: writer.provider, model: writer.model };
}

// ---------------------------------------------------------------------------
// Re-formatting a solution the owner has already read
// ---------------------------------------------------------------------------

/**
 * "The physics is right, the typesetting is wrong."
 *
 * A model writing under pressure sometimes puts correct LaTeX in the middle of a
 * sentence without the `$` that would make it render — `\Delta U_{YX}=-\Delta
 * U_{XY}` printed as those characters — or writes `\text{ J}` where a unit needs
 * `\mathrm{ J}`. `wrapStrayMath` (see lib/math-segments) catches most of it on
 * the way in, but the owner reading the bank will still meet a solution whose
 * shape is wrong in a way no regular expression fixes.
 *
 * This rewrites the formatting and nothing else: the same steps, the same
 * numbers, the same conclusion. The digits are compared before the result is
 * offered, because a proof-reader that "corrects" a sign has answered a
 * different question.
 */
export interface ReformattedSolution {
  latex: string;
  finalAnswer: string;
  provider: string;
  model: string;
  /** True when the rewrite changed a digit — the caller decides what to do. */
  digitsChanged: boolean;
}

function reformatPrompt(q: SourceQuestion, draft: string, note: string): string {
  const instruction = note.trim()
    ? `The owner read this solution and asked for this, specifically:\n${note.trim()}`
    : "The owner read this solution and asked for the formatting to be cleaned up.";
  return `You are a LaTeX proof-reader for a JEE Main answer key. Rewrite the solution below so that it renders perfectly in the app and reads cleanly on a phone, without changing a single number, sign, symbol, step or conclusion.

${describe(q)}

${instruction}

WHAT IS WRONG WITH IT, IN GENERAL: every mathematical expression must sit inside $...$ (inline) or $$...$$ on its own line (display). A formula outside the delimiters is printed as literal backslashes and underscores. Units go in \\mathrm{} inside the maths. One step per line, no walls of text, no Markdown.

SOLUTION TO REWRITE:
${draft}

${FORMAT_RULES}

Return JSON only: {"solution_latex": "...", "final_answer": "<the same final answer>"}.`;
}

export async function rewriteSolutionFormatting(q: SourceQuestion, note = ""): Promise<ReformattedSolution | null> {
  const draft = cleanSolutionText(q.solution_latex ?? "");
  if (!draft) return null;

  const first = await generateJson<{ solution_latex: string; final_answer: string }>({
    prompt: reformatPrompt(q, draft, note),
    schema: SOLUTION_SCHEMA,
    temperature: 0,
    topP: 0.9,
    maxOutputTokens: 8192,
  });

  let latex = cleanSolutionText(first.data?.solution_latex ?? "");
  let finalAnswer = (first.data?.final_answer ?? "").trim();
  let writer = { provider: first.provider, model: first.model };
  if (!latex) return null;

  // One model repair of anything KaTeX refuses, as in the writer itself.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const problem = solutionMarkupProblem(latex);
    if (!problem) break;
    try {
      const repaired = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: repairPrompt(q, latex, problem),
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.8,
        maxOutputTokens: 8192,
      });
      const candidate = cleanSolutionText(repaired.data?.solution_latex ?? "");
      if (!candidate || digitSequence(candidate) !== digitSequence(latex)) break;
      latex = candidate;
      finalAnswer = (repaired.data?.final_answer ?? finalAnswer).trim();
      writer = { provider: repaired.provider, model: repaired.model };
    } catch {
      break;
    }
  }

  return {
    latex,
    finalAnswer,
    provider: writer.provider,
    model: writer.model,
    digitsChanged: digitSequence(latex) !== digitSequence(draft),
  };
}

export interface CondensedStoredResult {
  changed: boolean;
  latex: string;
  provider: string;
  model: string;
}

/**
 * Shorten an already-stored verbose solution (for example, earlier Gemini
 * drafts) into the crisp 4–8 line exam-key style, checking KaTeX rendering and
 * answer-key agreement before accepting the shortened text.
 *
 * Returns `null` when providers fail or verification disagrees so the caller
 * leaves the row unmarked and can try again later.
 */
export async function condenseStoredSolution(q: SourceQuestion): Promise<CondensedStoredResult | null> {
  const draft = cleanSolutionText(q.solution_latex ?? "");
  if (!draft || !needsStoredCondense(draft)) {
    return { changed: false, latex: draft, provider: "", model: "" };
  }

  const bonus = isBonusAnswer(q.correct_answer);
  const answerHint = bonus ? "BONUS" : q.correct_answer.trim();
  const condensed = await generateJson<{ solution_latex: string; final_answer: string }>({
    prompt: condensePrompt(q, draft, answerHint),
    schema: SOLUTION_SCHEMA,
    temperature: 0,
    topP: 0.85,
    maxOutputTokens: 4096,
  });

  let latex = cleanSolutionText(condensed.data?.solution_latex ?? "");
  let finalAnswer = (condensed.data?.final_answer ?? answerHint).trim();
  let writer = { provider: condensed.provider, model: condensed.model };
  if (!latex) return null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const problem = solutionMarkupProblem(latex);
    if (!problem) break;
    try {
      const repaired = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: repairPrompt(q, latex, problem),
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.8,
        maxOutputTokens: 8192,
      });
      const candidate = cleanSolutionText(repaired.data?.solution_latex ?? "");
      if (!candidate || digitSequence(candidate) !== digitSequence(latex)) break;
      latex = candidate;
      finalAnswer = (repaired.data?.final_answer ?? finalAnswer).trim();
      writer = { provider: repaired.provider, model: repaired.model };
    } catch {
      break;
    }
  }

  if (solutionMarkupProblem(latex) || hasScratchpadChatter(latex)) return null;

  const agrees = bonus || answerAgrees(q, finalAnswer) || (await judgeEquivalence(q, finalAnswer));
  if (!agrees) return null;

  if (!isCondensedImprovement(draft, latex)) {
    // Only mark as already minimal if the existing draft was not a scratchpad leak
    // or giant > 1200 char wall; otherwise let a later call retry.
    if (draft.length <= 1200 && draft.includes("\n") && !hasScratchpadChatter(draft)) {
      return { changed: false, latex: draft, provider: "", model: "" };
    }
    return null;
  }

  return { changed: true, latex, provider: writer.provider, model: writer.model };
}

// ---------------------------------------------------------------------------
// The queue the office reads
// ---------------------------------------------------------------------------

export interface JobGate {
  skip: boolean;
  note: string | null;
}

/** Asked before writing for a student: has this question already failed twice? */
export async function solutionJobGate(
  client: SupabaseClient,
  token: string | undefined,
  id: string,
): Promise<JobGate> {
  if (!token) return { skip: false, note: null };
  const { data, error } = await client.rpc("solution_job_gate", { p_token: token, p_id: id });
  if (error || !data) return { skip: false, note: null };
  const record = data as { skip?: boolean; note?: string | null };
  return { skip: Boolean(record.skip), note: record.note ?? null };
}

async function recordJob(
  client: SupabaseClient,
  token: string | undefined,
  id: string,
  ok: boolean,
  note: string,
): Promise<void> {
  if (!token) return;
  try {
    await client.rpc("finish_solution_job", {
      p_token: token,
      p_id: id,
      p_ok: ok,
      p_note: note.slice(0, 500),
    });
  } catch {
    /* the queue is bookkeeping — never let it fail a solution */
  }
}

// ---------------------------------------------------------------------------

export async function buildSolution(
  client: SupabaseClient,
  q: SourceQuestion,
  token: string | undefined,
): Promise<GeneratedSolution> {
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

  // A question that has already failed twice is not rewritten again. Without
  // this, every "write missing solutions" click paid for the same broken answer.
  const gate = await solutionJobGate(client, token, q.id);
  if (gate.skip) {
    return {
      id: q.id,
      status: "unavailable",
      solution_latex: "",
      note: gate.note ?? "This question was set aside after repeated failures. The answer key is correct.",
    };
  }

  let draft = await writeDraft(q);
  if (!draft) {
    const note = "The solution writer returned nothing.";
    await recordJob(client, token, q.id, false, note);
    return { id: q.id, status: "unavailable", solution_latex: "", note };
  }

  // A withdrawn question has nothing to agree with: the gate is the renderer, not
  // the key. Everything else still applies, so a broken formula is still withheld.
  const bonus = isBonusAnswer(q.correct_answer);
  let verified = bonus || answerAgrees(q, draft.finalAnswer);
  if (!verified) verified = await judgeEquivalence(q, draft.finalAnswer);

  // One corrective attempt: tell the model what the printed key says and make it redo the work.
  if (!verified) {
    const retry = await writeDraft(q, { answer: draft.finalAnswer, wanted: q.correct_answer });
    if (retry) {
      draft = retry;
      verified = answerAgrees(q, draft.finalAnswer);
      if (!verified) verified = await judgeEquivalence(q, draft.finalAnswer);
    }
  }

  if (!verified) {
    // Never show a worked solution that contradicts the printed key.
    const note = `The written solution did not end at the official answer (${q.correct_answer}), so it was withheld.`;
    await recordJob(client, token, q.id, false, note);
    return { id: q.id, status: "unavailable", solution_latex: "", note };
  }

  // The last gate is the real renderer, not a pattern: a formula KaTeX refuses
  // would reach the student as a red error box.
  const problem = solutionMarkupProblem(draft.latex);
  if (problem) {
    const note = `The written solution would not render (${problem}), so it was withheld.`;
    await recordJob(client, token, q.id, false, note);
    return { id: q.id, status: "unavailable", solution_latex: "", note };
  }

  if (!token) {
    return { id: q.id, status: "ai_verified", solution_latex: draft.latex, note: "" };
  }

  // Keep the verified solution. Storing it here is what stops a reopened question
  // from writing a brand-new solution.
  const { data: storeOutcome, error: storeError } = await client.rpc("store_solution_draft", {
    p_id: q.id,
    p_solution: draft.latex,
    p_token: token,
    p_provider: draft.provider,
    p_model: draft.model,
  });
  const outcome = String(storeOutcome ?? "");

  if (!storeError && (outcome === "stored" || outcome === "exists")) {
    await recordJob(client, token, q.id, true, "");
    return { id: q.id, status: "cached", solution_latex: draft.latex, note: "", official: false, confirmed: false };
  }

  if (!storeError && outcome === "conflict") {
    // Another writer stored a different solution while this one was being
    // written. Show theirs so two students never read two different texts.
    const { data: current } = await createAdminClient()
      .from("questions")
      .select("solution_latex,solution_status")
      .eq("id", q.id)
      .maybeSingle();
    const text = String(current?.solution_latex ?? "").trim();
    if (text) {
      await recordJob(client, token, q.id, true, "");
      return {
        id: q.id,
        status: "cached",
        solution_latex: text,
        note: "",
        official: current?.solution_status === "official",
        confirmed: current?.solution_status === "ai_confirmed",
      };
    }
  }

  // Storage unavailable or refused: keep the text visible, signed, so a student
  // can confirm it and the next click does not pay for it again.
  return {
    id: q.id,
    status: "ai_verified",
    solution_latex: draft.latex,
    note: storeError ? `Solution storage failed: ${storeError.message}` : "",
    signature: signSolution(q.id, draft.latex, token),
  };
}
