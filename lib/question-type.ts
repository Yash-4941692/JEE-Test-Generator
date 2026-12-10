import type { QuestionType } from "./types";

/**
 * One place that decides what a question's `type` is.
 *
 * The database only allows `'MCQ'` or `'NUMERICAL'`, and an earlier version of the importer
 * compared with `=== "NUMERICAL"` — so a perfectly reasonable `"Numerical"`, `"NUM"`, `"Numeric"`,
 * `"Integer"` or `"NAT"` was silently rewritten to MCQ and then rejected for having no options.
 * Everything that ingests questions now goes through this function instead.
 */
const NUMERICAL_ALIASES = new Set([
  "NUMERICAL",
  "NUMERIC",
  "NUMERICALVALUE",
  "NUMERICALANSWER",
  "NUM",
  "NUMS",
  "INTEGER",
  "INTEGERTYPE",
  "NAT",
  "NONMCQ",
  "NONMULTIPLECHOICE",
  "SUBJECTIVE",
  "SA",
  "SHORTANSWER",
  "FILLINTHEBLANK",
  "FITB",
  "VALUE",
]);

const MCQ_ALIASES = new Set([
  "MCQ",
  "MCQS",
  "MCQMULTIPLE",
  "MULTIPLECHOICE",
  "MULTIPLECHOICEQUESTION",
  "SINGLECORRECT",
  "SINGLECORRECTANSWER",
  "OBJECTIVE",
  "SCQ",
  "MSQ",
  "MCQMULTIPLECORRECT",
]);

function hasOptions(options: Record<string, string> | null | undefined): boolean {
  if (!options) return false;
  return ["A", "B", "C", "D"].filter((key) => String(options[key] ?? "").trim()).length >= 2;
}

export function normalizeQuestionType(
  value: unknown,
  options?: Record<string, string> | null,
): QuestionType {
  const key = String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  if (NUMERICAL_ALIASES.has(key)) return "NUMERICAL";
  if (MCQ_ALIASES.has(key)) return "MCQ";
  // Unknown or missing label: the options themselves are the best evidence.
  return hasOptions(options) ? "MCQ" : "NUMERICAL";
}
