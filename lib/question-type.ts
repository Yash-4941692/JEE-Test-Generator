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
 * says "Medium", "medium", "Difficult", "Tough", "Easy (1)", "Level 2", "1/2/3"
 * or even nests it as `{ "level": "Hard" }`. An earlier version compared with
 * `=== "Easy" || === "Hard"`, so every one of those imports was silently stored
 * as `Moderate` — which is why an entire imported bank can end up telling every
 * student that every question is moderate.
 *
 * `readDifficulty` never guesses silently: it reports whether it understood the
 * value, so the importer can tell the admin "these 280 values were not
 * recognised" instead of quietly flattening the paper difficulty.
 */
const EXACT_DIFFICULTY: Record<string, Difficulty> = {
  EASY: "Easy",
  E: "Easy",
  E1: "Easy",
  L1: "Easy",
  LEVEL1: "Easy",
  "1": "Easy",
  SIMPLE: "Easy",
  BASIC: "Easy",
  LOW: "Easy",
  BEGINNER: "Easy",
  LIGHT: "Easy",
  EASYISH: "Easy",
  MODERATE: "Moderate",
  MEDIUM: "Moderate",
  M: "Moderate",
  M2: "Moderate",
  MED: "Moderate",
  MOD: "Moderate",
  L2: "Moderate",
  LEVEL2: "Moderate",
  "2": "Moderate",
  AVERAGE: "Moderate",
  NORMAL: "Moderate",
  INTERMEDIATE: "Moderate",
  MID: "Moderate",
  MIDDLE: "Moderate",
  STANDARD: "Moderate",
  BALANCED: "Moderate",
  HARD: "Hard",
  H: "Hard",
  H3: "Hard",
  MEDHARD: "Hard",
  L3: "Hard",
  LEVEL3: "Hard",
  "3": "Hard",
  DIFFICULT: "Hard",
  TOUGH: "Hard",
  TOUGHER: "Hard",
  ADVANCED: "Hard",
  HIGH: "Hard",
  CHALLENGING: "Hard",
  COMPLEX: "Hard",
  TRICKY: "Hard",
  EXPERT: "Hard",
};

/** Word stems, scanned in order of appearance so "Easy (1)" and "L3 - Hard" work. */
const DIFFICULTY_WORDS: [string, Difficulty][] = [
  ["EASY", "Easy"],
  ["SIMPLE", "Easy"],
  ["BASIC", "Easy"],
  ["BEGIN", "Easy"],
  ["LIGHT", "Easy"],
  ["FOUNDATION", "Easy"],
  ["MODERATE", "Moderate"],
  ["MEDIUM", "Moderate"],
  ["AVERAGE", "Moderate"],
  ["NORMAL", "Moderate"],
  ["INTERMEDIATE", "Moderate"],
  ["BALANCED", "Moderate"],
  ["MIDDLE", "Moderate"],
  ["HARD", "Hard"],
  ["DIFFICULT", "Hard"],
  ["TOUGH", "Hard"],
  ["ADVANCED", "Hard"],
  ["CHALLENG", "Hard"],
  ["COMPLEX", "Hard"],
  ["TRICKY", "Hard"],
  ["EXPERT", "Hard"],
];

/** Keys an import might use to carry the difficulty, most specific first. */
export const DIFFICULTY_KEYS = [
  "difficulty",
  "difficulty_level",
  "difficultyLevel",
  "difficultyLabel",
  "difficulty_label",
  "level",
  "complexity",
  "hardness",
  "diff",
] as const;

export interface DifficultyReading {
  value: Difficulty;
  /** What the file actually said, for reporting back to the admin. */
  raw: string;
  recognised: boolean;
}

function fromScale(n: number): Difficulty | null {
  if (!Number.isFinite(n) || n < 1) return null;
  if (n <= 1) return "Easy";
  if (n === 2) return "Moderate";
  // 1–3 and 1–5 scales both put everything above the middle at the hard end.
  return "Hard";
}

/** Reads a scalar (or a nested object) difficulty label. */
export function readDifficulty(input: unknown): DifficultyReading {
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
    for (const key of ["level", "label", "value", "name", "text", "difficulty"]) {
      const inner = record[key];
      if (inner !== undefined && inner !== null && typeof inner !== "object") {
        const reading = readDifficulty(inner);
        if (reading.recognised) return reading;
      }
    }
    return { value: "Moderate", raw: rawOf(input), recognised: false };
  }

  if (typeof input === "number") {
    const scaled = fromScale(input);
    return scaled
      ? { value: scaled, raw: String(input), recognised: true }
      : { value: "Moderate", raw: String(input), recognised: false };
  }

  const text = String(input ?? "").trim();
  const key = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!key) return { value: "Moderate", raw: text, recognised: false };

  const exact = EXACT_DIFFICULTY[key];
  if (exact) return { value: exact, raw: text, recognised: true };

  // "L2", "LVL 2", "Level 2", "Difficulty 2": a level prefix plus a digit.
  const levelMatch = key.match(/^(?:L|LVL|LEVEL|DIFF|DIFFICULTY|D)([1-9])$/);
  if (levelMatch) {
    const scaled = fromScale(Number(levelMatch[1]));
    if (scaled) return { value: scaled, raw: text, recognised: true };
  }

  // Bare numbers: 1 = Easy, 2 = Moderate, 3+ = Hard (1–3 and 1–5 scales).
  if (/^\d{1,2}$/.test(key)) {
    const scaled = fromScale(Number(key));
    return scaled
      ? { value: scaled, raw: text, recognised: true }
      : { value: "Moderate", raw: text, recognised: false };
  }

  // "Level 2", "L3", "Lvl1", "2 - Medium", "Easy (1)": find the earliest word stem.
  let best: { index: number; value: Difficulty; length: number } | null = null;
  for (const [word, value] of DIFFICULTY_WORDS) {
    const index = key.indexOf(word);
    if (index < 0) continue;
    if (!best || index < best.index || (index === best.index && word.length > best.length)) {
      best = { index, value, length: word.length };
    }
  }
  if (best) return { value: best.value, raw: text, recognised: true };

  // Unknown or missing: "Moderate" is the honest neutral, never a guess at Hard.
  return { value: "Moderate", raw: text, recognised: false };
}

function rawOf(value: unknown): string {
  try {
    return typeof value === "string" ? value : JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

/**
 * Reads difficulty from a whole question object, accepting the handful of key
 * spellings real exports use (`difficulty`, `difficulty_level`, `level`, …).
 */
export function readQuestionDifficulty(record: Record<string, unknown>): DifficultyReading {
  let fallback: DifficultyReading | null = null;
  for (const key of DIFFICULTY_KEYS) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && !value.trim()) continue;
    const reading = readDifficulty(value);
    // A readable key wins even if an earlier one was gibberish.
    if (reading.recognised) return reading;
    if (!fallback) fallback = reading;
  }
  return fallback ?? { value: "Moderate", raw: "", recognised: false };
}

/** Backwards-compatible shim: the value only. */
export function normalizeDifficulty(value: unknown): Difficulty {
  return readDifficulty(value).value;
}
