import { Type } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AiDeadlineError, generateJson } from "./ai";
import { answerMatches, isBonusAnswer, normalizeAnswer } from "./scoring";
import {
  cleanSolutionText,
  digitSequence,
  solutionCompletenessProblem,
  solutionGarbleProblem,
  solutionMarkupProblem,
} from "./solution-latex";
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
  diagram_urls?: string[] | null;
}

export function questionImages(q: Pick<SourceQuestion, "diagram_urls">): string[] {
  return (q.diagram_urls ?? [])
    .filter((u): u is string => typeof u === "string" && /^data:image\/|^https?:\/\//i.test(u.trim()))
    .slice(0, 4);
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

/** Solutions longer than this or splitting trivial steps across too many display blocks get condensed into medium-length exam-key form. */
export const MAX_CONCISE_CHARS = 950;
export const MAX_DISPLAY_BLOCKS = 10;
export const MAX_DRAFT_CHARS = 1350;
export const MAX_DRAFT_DISPLAY_BLOCKS = 12;

const DISPLAY_BLOCK_RE = /\$\$[\s\S]+?\$\$/g;

export function countDisplayBlocks(text: string): number {
  return text.match(DISPLAY_BLOCK_RE)?.length ?? 0;
}

const SCRATCHPAD_RE =
  /\b(?:wait\s*:|wait,?\s+(?:let us|let's|no,|actually|i\s+need|using)|let\s+us\s+re-?(?:evaluate|verify|solve|check|add)|let's\s+re-?(?:evaluate|verify|solve|check|add)|let\s+us\s+double[- ]?check|wait\s*[—-])\b/i;

const KEY_FORCING_RE =
  /\b(?:answer\s+key|key\s+says|official\s+(?:answer\s+)?key|printed\s+key|given\s+answer|using\s+correct\s+values|or\s+similar\s+gives|known\s+derivation|not\s+matching\s+the\s+options|does\s+not\s+match\s+any\s+option|doesn't\s+match\s+any\s+option|closest\s+option|assuming\s+a\s+typo|since\s+the\s+(?:official\s+)?answer\s+is|corresponding\s+to\s+the\s+given\s+options|(?:effective|required|correct)\s+\w+\s+for\s+option\s*\(?[A-D]\)?|looking\s+at\s+option\s*\(?[A-D]\)?|to\s+match\s+(?:the\s+)?option)\b/i;

export function hasScratchpadChatter(text: string): boolean {
  return SCRATCHPAD_RE.test(text);
}

export function hasKeyForcing(text: string): boolean {
  return KEY_FORCING_RE.test(text);
}

export function isTaintedSolution(text: string): boolean {
  return hasScratchpadChatter(text) || hasKeyForcing(text);
}

export function needsCondense(text: string, limit = MAX_CONCISE_CHARS): boolean {
  return (
    text.length > limit ||
    hasScratchpadChatter(text) ||
    countDisplayBlocks(text) > MAX_DISPLAY_BLOCKS
  );
}

/**
 * Stored solutions need cleanup when they:
 * - belong to a diagram question that was previously solved blind without its image,
 * - leak scratchpad chatter or force/cite the answer key (must be re-solved blind),
 * - are a single unbroken paragraph with zero line breaks, or
 * - exceed medium-length bounds (>950 chars or >10 separate display-math blocks).
 * Clean, medium-length multi-line solutions without diagrams are left untouched.
 */
export function needsStoredCondense(text: string, hasDiagrams = false): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    hasDiagrams ||
    isTaintedSolution(trimmed) ||
    solutionGarbleProblem(trimmed) !== null ||
    solutionMarkupProblem(trimmed) !== null ||
    !trimmed.includes("\n") ||
    trimmed.length > MAX_CONCISE_CHARS ||
    countDisplayBlocks(trimmed) > MAX_DISPLAY_BLOCKS
  );
}

export function isCondensedImprovement(original: string, candidate: string): boolean {
  const trimmed = candidate.trim();
  if (trimmed.length < 20 || isTaintedSolution(trimmed)) return false;
  return (
    trimmed.length < original.trim().length ||
    countDisplayBlocks(trimmed) < countDisplayBlocks(original) ||
    (!original.includes("\n") && trimmed.includes("\n") && trimmed.length <= original.trim().length + 100)
  );
}

const FORMAT_RULES = `OUTPUT FORMAT — the app renders your text with KaTeX, so it must be valid LaTeX and nothing else:
- Inline maths in single $...$, display maths in $$...$$ on its own line (never triple $$$).
- Double-escape every LaTeX backslash inside JSON strings (e.g. \\\\mathrm{m}, \\\\text{ or }, \\\\times, \\\\theta, \\\\frac{}{}) so JSON parsing never strips \\t, \\f, \\b, \\r, or \\n. Prefer \\\\mathrm{...} over \\\\text{...} for units.
- Every formula, however small, sits INSIDE those delimiters. Writing \\Delta U or U_{XY} in a bare sentence prints the backslash and the braces instead of the symbol — that is the single most common way a solution looks broken. If it has a letter with a subscript, or a Greek name, or an equals sign, delimit it.
- Aim for a MEDIUM-LENGTH solution (4 to 8 clear steps, roughly 350 to 900 characters total): complete enough that a student sees every key formula, substitution, and result, without bloating into 15+ lines of trivial micro-steps.
- Combine 2–3 consecutive trivial arithmetic simplifications onto one chained $$...$$ equation (using = or \\implies) or one compact \\begin{aligned}...\\end{aligned} block instead of emitting a separate $$...$$ line for every single calculation.
- Use clean spacing: separate distinct logical steps with a blank line (\\n\\n), and place a brief lead-in label on the line right before its $$...$$ equation.
- Never cram multiple algebraic equations inline inside a long prose paragraph — display equations $$...$$ carry the working.
- KaTeX-supported commands only: \\frac{}{}, \\sqrt{}, \\times, \\rightarrow, \\mathrm{...}, \\begin{aligned}...\\end{aligned}. Never \\begin{align}, never \\ce{...}, never \\over, never \\label or \\tag.
- No Markdown (no #, **, backticks, tables, bullet lists with -), no HTML, no images.
- Plain sentences outside the $ signs. Units in \\mathrm{...} inside maths.
- Never mention that you are an AI, never hedge, never ask a question.`;

function describe(q: SourceQuestion, includeKey = false): string {
  const options = q.options_json
    ? Object.entries(q.options_json)
        .filter(([, value]) => value && value.trim())
        .map(([key, value]) => `(${key}) ${value}`)
        .join("\n")
    : "";
  // Only reveal the printed key when explicitly requested (retry or bonus):
  // hiding it on the blind first pass stops a model from faking arithmetic to
  // force an answer it didn't actually derive.
  const key = isBonusAnswer(q.correct_answer)
    ? "Official answer key: BONUS — this question was withdrawn, and its marks were awarded to every candidate. There is no correct option to match."
    : includeKey
      ? `Official answer key: ${q.correct_answer}`
      : "";
  const diagrams = questionImages(q).length
    ? "Diagram(s) attached: read all geometry, labels, axes, circuit values, and graph coordinates directly from the attached image(s). Never invent or reverse-engineer missing values from the options."
    : "";
  return [
    `Subject: ${q.subject}`,
    `Chapter: ${q.chapter}`,
    `Type: ${q.type === "MCQ" ? "single-correct MCQ with options A-D" : "numerical-value question (no options)"}`,
    `Question:\n${q.statement_latex}`,
    diagrams,
    options ? `Options:\n${options}` : "",
    key,
  ]
    .filter(Boolean)
    .join("\n");
}

function solvePrompt(q: SourceQuestion, previous?: { answer: string; wanted: string }): string {
  const correction = previous
    ? `\n\nYOUR PREVIOUS ATTEMPT WAS WRONG. It ended at "${previous.answer}" but the printed answer key says "${previous.wanted}". Find the error in your physics/maths and re-derive cleanly from the printed question. NEVER cite or mention the answer key, NEVER alter the given numbers, and NEVER force an equation to match "${previous.wanted}". If your honest working still does not reach "${previous.wanted}", return the actual answer you derived.`
    : "";
  const bonus = isBonusAnswer(q.correct_answer)
    ? `\n\nTHIS IS A BONUS (WITHDRAWN) QUESTION. The paper awarded its marks to every candidate, so no option is the answer. Still write the solution the paper intended: the standard method, the numbers, and which option the working supports. End by saying plainly that the question was withdrawn and awarded to all — do not claim the key names an option.`
    : "";

  return `You are a JEE Main physics/chemistry/mathematics teacher writing a clean, medium-length answer-key solution.

${describe(q, Boolean(previous))}

Solve the question honestly with clear, equation-first step-by-step working at a crisp MEDIUM length (typically 4 to 8 steps, roughly 350 to 900 characters):
1. State the core principle or formula directly in one short line (do not restate the question).
2. Show every key formula, substitution, and intermediate relation using standalone display equations $$...$$. Keep text connectors brief (e.g. "Substitute the values:", "Case 1:", "Simplifying:") right above each equation, and separate distinct logical steps with a blank line (\\n\\n).
3. Do NOT pad the solution into 15–30 micro-lines: combine 2–3 trivial arithmetic steps onto one chained $$...$$ equation (using = or \\implies) or one compact \\begin{aligned}...\\end{aligned} block. For counting or casework problems, group cases by symmetry or formula instead of enumerating dozens of pairs one by one.
4. End solution_latex after a blank line with one complete concluding sentence starting with "Therefore," that states the exact answer you derived (for example: "Therefore, the value of $x$ is $2$." or "Therefore, option (B) is correct."). Never stop at a bare "Therefore" and never leave an unfinished expression or dangling comma at the end.

Do all scratch work before writing the JSON. Never put false starts, self-checks, thinking out loud ("Wait", "Let us re-evaluate"), or references to an answer key inside solution_latex.

"final_answer" must be the bare answer you derived: for an MCQ the single letter A, B, C or D; for a numerical question the number only (no unit, no text). ${isBonusAnswer(q.correct_answer) ? 'For this withdrawn question, give the letter your working supports, or BONUS if the question cannot be answered as printed.' : ""}

${FORMAT_RULES}${bonus}${correction}

Return JSON only: {"solution_latex": "...", "final_answer": "..."}.`;
}

function condensePrompt(q: SourceQuestion, draft: string, finalAnswer: string): string {
  const bonus = isBonusAnswer(q.correct_answer);
  const keepLine = bonus
    ? "Keep the same conclusion and note plainly that the question was withdrawn (BONUS)."
    : `Keep the exact final answer (${finalAnswer}).`;
  const jsonAnswer = bonus ? "<option letter or BONUS>" : finalAnswer;

  return `You are a JEE Main answer-key editor. Tighten the draft solution below into a crisp, well-spaced MEDIUM-LENGTH exam-key solution (4 to 8 steps, roughly 350 to 900 characters).

${describe(q, false)}

WHAT TO FIX:
- Keep every real mathematical step, substitution, and equation intact in $$...$$ display blocks, while cutting filler prose, repeated statements, restated question text, and trivial line-by-line micro-arithmetic.
- Combine consecutive trivial simplifications onto a single chained $$...$$ line (= or \\implies) or a compact \\begin{aligned}...\\end{aligned} block so there are at most ~8–10 display blocks total. For casework, group symmetric/repeated cases instead of listing every single numerical pair.
- Remove any scratchpad thoughts ("Wait", "Let us re-evaluate", "Checking") or key mentions.
- Use clean spacing: separate distinct logical steps with a blank line (\\n\\n), place display equations $$...$$ on their own lines, and keep trailing punctuation inside $$...$$ or right after inline $...$.
- End after a blank line with one complete concluding sentence starting with "Therefore," stating the final answer — never stop at a bare "Therefore" or an unfinished expression.
- ${keepLine}

DRAFT TO CLEAN UP:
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

async function judgeEquivalence(q: SourceQuestion, generated: string, deadlineAt?: number): Promise<boolean> {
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
      deadlineAt,
    });
    return Boolean(result.data?.same_answer);
  } catch (error) {
    if (error instanceof AiDeadlineError) throw error;
    return false;
  }
}

const INLINE_MATH_RE = /(?<!\$)\$(?!\$)([^$\n]+?)\$(?!\$)/g;
const MATH_OP_RE = /=|\\(?:Rightarrow|implies|frac|sqrt|int|sum)\b/g;

/**
 * Style guard applied only to newly written/rewritten drafts so lightweight
 * models cannot cram derivations into prose walls, omit $$...$$ equations, or
 * pad solutions with 15+ micro-steps / >1350 chars.
 * Existing rows stored in Supabase are never checked with this.
 */
export function solutionStyleProblem(
  latex: string,
  q: Pick<SourceQuestion, "subject" | "type">,
  opts?: { allowVerbose?: boolean },
): string | null {
  const trimmed = latex.trim();
  if (!trimmed) return null;

  const displayBlocks = countDisplayBlocks(trimmed);
  const hasDisplayMath = displayBlocks > 0;
  const proseOnly = trimmed.replace(/\$\$[\s\S]*?\$\$/g, "");
  let inlineMathOps = 0;

  for (const rawLine of proseOnly.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const inlineBlocks = [...line.matchAll(INLINE_MATH_RE)].map((m) => m[1]);
    for (const block of inlineBlocks) {
      inlineMathOps += block.match(MATH_OP_RE)?.length ?? 0;
    }

    if (line.length > 280) {
      return "prose line is too long; break steps into short lines with $$...$$ display math";
    }
    if (
      line.length > 210 &&
      (inlineBlocks.length >= 2 || inlineBlocks.some((b) => /=|\\(?:Rightarrow|implies)\b/.test(b)))
    ) {
      return "crammed equations into a long prose line; put each step in $$...$$ display math";
    }
  }

  if (!hasDisplayMath && (q.subject === "Mathematics" || q.type === "NUMERICAL" || inlineMathOps >= 3)) {
    return "solution lacks $$...$$ display equations for its mathematical steps";
  }

  if (!opts?.allowVerbose) {
    if (trimmed.length > MAX_DRAFT_CHARS) {
      return "solution is too long; tighten into a medium-length 4–8 step solution (~350–900 chars)";
    }
    if (displayBlocks > MAX_DRAFT_DISPLAY_BLOCKS) {
      return "too many separate $$...$$ lines; combine consecutive trivial arithmetic steps cleanly";
    }
  }

  return null;
}

function validateDraftPayload(
  q: SourceQuestion,
  data: { solution_latex?: string; final_answer?: string },
  opts?: { allowScratchpad?: boolean; allowVerboseBeforeCondense?: boolean },
): string | null {
  const latex = cleanSolutionText(data?.solution_latex ?? "");
  if (!latex) return "solution_latex is empty";
  const garble = solutionGarbleProblem(latex);
  if (garble) return garble;
  if (hasKeyForcing(latex)) return "solution references the answer key or forces an answer";
  if (!opts?.allowScratchpad && hasScratchpadChatter(latex)) return "solution leaks scratchpad chatter";
  const incomplete = solutionCompletenessProblem(latex, {
    type: q.type,
    finalAnswer: data?.final_answer ?? "",
    isBonus: isBonusAnswer(q.correct_answer),
  });
  if (incomplete) return `incomplete solution (${incomplete})`;
  const style = solutionStyleProblem(latex, q, { allowVerbose: opts?.allowVerboseBeforeCondense });
  if (style) return style;
  return null;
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
  deadlineAt?: number,
): Promise<{ latex: string; finalAnswer: string; provider: string; model: string } | null> {
  const images = questionImages(q);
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
    images,
    deadlineAt,
    validate: (data) => validateDraftPayload(q, data, { allowScratchpad: true, allowVerboseBeforeCondense: true }),
  });

  let latex = cleanSolutionText(first.data?.solution_latex ?? "");
  let finalAnswer = (first.data?.final_answer ?? "").trim();
  let writer = { provider: first.provider, model: first.model };
  if (!latex) return null;

  // If a reasoning model wrote a long wall of text or leaked scratchpad chatter,
  // tighten it into clean medium-length exam-key lines before storing (never keep key-forced drafts).
  if (hasKeyForcing(latex)) return null;

  if (
    needsCondense(latex) &&
    (isBonusAnswer(q.correct_answer) || answerAgrees(q, finalAnswer)) &&
    (deadlineAt === undefined || deadlineAt - Date.now() > 16_000)
  ) {
    try {
      const condensed = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: condensePrompt(q, latex, finalAnswer),
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.85,
        maxOutputTokens: 4096,
        images,
        deadlineAt,
        validate: (data) => validateDraftPayload(q, data),
      });
      const candidate = cleanSolutionText(condensed.data?.solution_latex ?? "");
      const candidateAnswer = (condensed.data?.final_answer ?? finalAnswer).trim();
      const answerKept = isBonusAnswer(q.correct_answer) || answerAgrees(q, candidateAnswer);
      const improved =
        candidate.length < latex.length || countDisplayBlocks(candidate) < countDisplayBlocks(latex);
      if (candidate && improved && !isTaintedSolution(candidate) && answerKept) {
        latex = candidate;
        finalAnswer = candidateAnswer;
        writer = { provider: condensed.provider, model: condensed.model };
      }
    } catch (error) {
      if (error instanceof AiDeadlineError) throw error;
      /* keep the original draft if condensing fails */
    }
  }

  if (isTaintedSolution(latex)) return null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const problem = solutionMarkupProblem(latex);
    if (!problem) break;
    if (deadlineAt !== undefined && deadlineAt - Date.now() < 10_000) {
      throw new AiDeadlineError();
    }
    try {
      const repaired = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: repairPrompt(q, latex, problem),
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.8,
        maxOutputTokens: 8192,
        images,
        deadlineAt,
        validate: (data) => validateDraftPayload(q, data),
      });
      const candidate = cleanSolutionText(repaired.data?.solution_latex ?? "");
      // Only accept the repair when it renders and preserves every digit: a
      // proof-reader that "fixes" a sign has answered a different question.
      if (!candidate || digitSequence(candidate) !== digitSequence(latex)) break;
      latex = candidate;
      writer = { provider: repaired.provider, model: repaired.model };
    } catch (error) {
      if (error instanceof AiDeadlineError) throw error;
      break;
    }
  }

  if (
    solutionCompletenessProblem(latex, {
      type: q.type,
      finalAnswer,
      isBonus: isBonusAnswer(q.correct_answer),
    })
  ) {
    return null;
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

${describe(q, false)}

${instruction}

WHAT IS WRONG WITH IT, IN GENERAL: every mathematical expression must sit inside $...$ (inline) or $$...$$ on its own line (display). A formula outside the delimiters is printed as literal backslashes and underscores. Units go in \\mathrm{} inside the maths. Keep it medium length (4 to 8 clear steps, ~350–900 chars) with blank lines (\\n\\n) between distinct logical steps, combining consecutive trivial arithmetic onto one chained $$...$$ or compact \\begin{aligned} block instead of 15+ micro-lines. No walls of text, no Markdown. Put trailing commas or periods inside $$...$$ or directly after inline $...$ without leaving punctuation orphaned on its own line. Keep or complete the concluding "Therefore, ..." line so the solution never stops at a bare "Therefore".

SOLUTION TO REWRITE:
${draft}

${FORMAT_RULES}

Return JSON only: {"solution_latex": "...", "final_answer": "<the same final answer>"}.`;
}

export async function rewriteSolutionFormatting(
  q: SourceQuestion,
  note = "",
  options?: { deadlineAt?: number },
): Promise<ReformattedSolution | null> {
  const draft = cleanSolutionText(q.solution_latex ?? "");
  if (!draft) return null;

  const deadlineAt = options?.deadlineAt;
  const images = questionImages(q);
  const first = await generateJson<{ solution_latex: string; final_answer: string }>({
    prompt: reformatPrompt(q, draft, note),
    schema: SOLUTION_SCHEMA,
    temperature: 0,
    topP: 0.9,
    maxOutputTokens: 8192,
    images,
    deadlineAt,
    validate: (data) => validateDraftPayload(q, data),
  });

  let latex = cleanSolutionText(first.data?.solution_latex ?? "");
  let finalAnswer = (first.data?.final_answer ?? "").trim();
  let writer = { provider: first.provider, model: first.model };
  if (!latex) return null;

  // One model repair of anything KaTeX refuses, as in the writer itself.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const problem = solutionMarkupProblem(latex);
    if (!problem) break;
    if (deadlineAt !== undefined && deadlineAt - Date.now() < 10_000) break;
    try {
      const repaired = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: repairPrompt(q, latex, problem),
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.8,
        maxOutputTokens: 8192,
        images,
        deadlineAt,
        validate: (data) => validateDraftPayload(q, data),
      });
      const candidate = cleanSolutionText(repaired.data?.solution_latex ?? "");
      if (!candidate || digitSequence(candidate) !== digitSequence(latex)) break;
      latex = candidate;
      finalAnswer = (repaired.data?.final_answer ?? finalAnswer).trim();
      writer = { provider: repaired.provider, model: repaired.model };
    } catch (error) {
      if (error instanceof AiDeadlineError) throw error;
      break;
    }
  }

  if (
    solutionMarkupProblem(latex) ||
    isTaintedSolution(latex) ||
    solutionCompletenessProblem(latex, {
      type: q.type,
      finalAnswer,
      isBonus: isBonusAnswer(q.correct_answer),
    })
  ) {
    return null;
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
  outcome: "updated" | "kept" | "withhold";
  latex: string;
  provider: string;
  model: string;
}

/**
 * Clean up an already-stored verbose or tainted solution:
 * - If the stored text leaks scratchpad chatter or forced/faked an answer to
 *   match the key, throw it away and re-solve blind from scratch (withholding
 *   it if an honest derivation still cannot reach the key).
 * - Otherwise (clean single-paragraph or > 1500 char draft), tighten filler prose
 *   and format line-by-line while keeping every step a multi-step question needs.
 *
 * Returns `null` when providers are unavailable so the caller leaves the row
 * unmarked and can retry later.
 */
export async function condenseStoredSolution(
  q: SourceQuestion,
  options?: { deadlineAt?: number },
): Promise<CondensedStoredResult | null> {
  const draft = cleanSolutionText(q.solution_latex ?? "");
  const images = questionImages(q);
  const hasDiagrams = images.length > 0;
  if (!draft || !needsStoredCondense(draft, hasDiagrams)) {
    return { outcome: "kept", latex: draft, provider: "", model: "" };
  }

  const deadlineAt = options?.deadlineAt;
  const bonus = isBonusAnswer(q.correct_answer);

  // Tainted drafts or diagram questions previously solved without seeing the
  // diagram cannot be trusted by condensing the old text — re-solve honestly
  // from scratch with the image attached.
  if (isTaintedSolution(draft) || hasDiagrams) {
    let solved = await writeDraft(q, undefined, deadlineAt);
    if (!solved) {
      return { outcome: "withhold", latex: "", provider: "", model: "" };
    }
    let verified =
      bonus || answerAgrees(q, solved.finalAnswer) || (await judgeEquivalence(q, solved.finalAnswer, deadlineAt));
    if (!verified) {
      if (deadlineAt !== undefined && deadlineAt - Date.now() < 14_000) {
        throw new AiDeadlineError();
      }
      const retry = await writeDraft(q, { answer: solved.finalAnswer, wanted: q.correct_answer }, deadlineAt);
      if (retry) {
        solved = retry;
        verified =
          bonus || answerAgrees(q, solved.finalAnswer) || (await judgeEquivalence(q, solved.finalAnswer, deadlineAt));
      }
    }
    if (
      !verified ||
      solutionMarkupProblem(solved.latex) ||
      isTaintedSolution(solved.latex) ||
      solutionCompletenessProblem(solved.latex, {
        type: q.type,
        finalAnswer: solved.finalAnswer,
        isBonus: bonus,
      })
    ) {
      return { outcome: "withhold", latex: "", provider: "", model: "" };
    }
    return {
      outcome: "updated",
      latex: solved.latex,
      provider: solved.provider,
      model: solved.model,
    };
  }

  const answerHint = bonus ? "BONUS" : q.correct_answer.trim();
  const condensed = await generateJson<{ solution_latex: string; final_answer: string }>({
    prompt: condensePrompt(q, draft, answerHint),
    schema: SOLUTION_SCHEMA,
    temperature: 0,
    topP: 0.85,
    maxOutputTokens: 4096,
    images,
    deadlineAt,
    validate: (data) => validateDraftPayload(q, data),
  });

  let latex = cleanSolutionText(condensed.data?.solution_latex ?? "");
  let finalAnswer = (condensed.data?.final_answer ?? answerHint).trim();
  let writer = { provider: condensed.provider, model: condensed.model };
  if (!latex) return null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const problem = solutionMarkupProblem(latex);
    if (!problem) break;
    if (deadlineAt !== undefined && deadlineAt - Date.now() < 10_000) break;
    try {
      const repaired = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: repairPrompt(q, latex, problem),
        schema: SOLUTION_SCHEMA,
        temperature: 0,
        topP: 0.8,
        maxOutputTokens: 8192,
        images,
        deadlineAt,
        validate: (data) => validateDraftPayload(q, data),
      });
      const candidate = cleanSolutionText(repaired.data?.solution_latex ?? "");
      if (!candidate || digitSequence(candidate) !== digitSequence(latex)) break;
      latex = candidate;
      finalAnswer = (repaired.data?.final_answer ?? finalAnswer).trim();
      writer = { provider: repaired.provider, model: repaired.model };
    } catch (error) {
      if (error instanceof AiDeadlineError) throw error;
      break;
    }
  }

  if (
    solutionMarkupProblem(latex) ||
    isTaintedSolution(latex) ||
    solutionCompletenessProblem(latex, { type: q.type, finalAnswer, isBonus: bonus })
  ) {
    return null;
  }

  const agrees = bonus || answerAgrees(q, finalAnswer) || (await judgeEquivalence(q, finalAnswer, deadlineAt));
  if (!agrees) return null;

  if (!isCondensedImprovement(draft, latex)) {
    // If a genuinely multi-step solution already had line breaks and stayed
    // readable, keep it as-is rather than trapping it in a retry loop.
    if (draft.includes("\n")) {
      return { outcome: "kept", latex: draft, provider: "", model: "" };
    }
    return null;
  }

  return { outcome: "updated", latex, provider: writer.provider, model: writer.model };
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
  options?: { deadlineAt?: number },
): Promise<GeneratedSolution> {
  const deadlineAt = options?.deadlineAt;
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

  let draft = await writeDraft(q, undefined, deadlineAt);
  if (!draft) {
    const note = "The solution writer returned nothing.";
    await recordJob(client, token, q.id, false, note);
    return { id: q.id, status: "unavailable", solution_latex: "", note };
  }

  // A withdrawn question has nothing to agree with: the gate is the renderer, not
  // the key. Everything else still applies, so a broken formula is still withheld.
  const bonus = isBonusAnswer(q.correct_answer);
  let verified = bonus || answerAgrees(q, draft.finalAnswer);
  if (!verified) verified = await judgeEquivalence(q, draft.finalAnswer, deadlineAt);

  // One corrective attempt: tell the model what the printed key says and make it redo the work.
  if (!verified) {
    if (deadlineAt !== undefined && deadlineAt - Date.now() < 14_000) {
      throw new AiDeadlineError();
    }
    const retry = await writeDraft(q, { answer: draft.finalAnswer, wanted: q.correct_answer }, deadlineAt);
    if (retry) {
      draft = retry;
      verified = answerAgrees(q, draft.finalAnswer);
      if (!verified) verified = await judgeEquivalence(q, draft.finalAnswer, deadlineAt);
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

  const incomplete = solutionCompletenessProblem(draft.latex, {
    type: q.type,
    finalAnswer: draft.finalAnswer,
    isBonus: bonus,
  });
  if (incomplete) {
    const note = `The written solution was incomplete (${incomplete}), so it was withheld.`;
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
