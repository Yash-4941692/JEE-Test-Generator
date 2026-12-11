import type { Difficulty, QuestionType } from "./types";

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

/**
 * One place that decides a question's `difficulty`.
 *
 * The database accepts only `'Easy' | 'Moderate' | 'Hard'`, but real-world data
 * says "Medium", "medium", "Difficult", "Tough", "1/2/3"… An earlier version
 * compared with `=== "Easy" || === "Hard"`, so every one of those imports was
 * silently stored as `Moderate` — which is why an entire imported bank can end
 * up telling every student that every question is moderate.
 */
const EASY_ALIASES = new Set(["EASY", "E", "1", "SIMPLE", "BASIC", "LOW", "BEGINNER", "LIGHT", "EASYISH"]);
const MODERATE_ALIASES = new Set([
  "MODERATE",
  "MEDIUM",
  "M",
  "MED",
  "2",
  "AVERAGE",
  "NORMAL",
  "INTERMEDIATE",
  "MID",
  "MIDDLE",
  "STANDARD",
]);
const HARD_ALIASES = new Set([
  "HARD",
  "H",
  "3",
  "DIFFICULT",
  "TOUGH",
  "ADVANCED",
  "HIGH",
  "CHALLENGING",
  "COMPLEX",
  "TRICKY",
  "TOUGHER",
]);

export function normalizeDifficulty(value: unknown): Difficulty {
  const key = String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (EASY_ALIASES.has(key)) return "Easy";
  if (HARD_ALIASES.has(key)) return "Hard";
  if (MODERATE_ALIASES.has(key)) return "Moderate";
  // Unknown or missing: "Moderate" is the honest neutral, never a guess at Hard.
  return "Moderate";
}
