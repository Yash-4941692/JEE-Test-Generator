import { MOCK_STRUCTURE } from "./generator";
import { SUBJECTS, type Subject } from "./types";

/**
 * A mock that is a real paper — and nothing else.
 *
 * JEE Main 2025 and 2026 were held in January and April, two shifts a day, and
 * every shift is its own paper of 75 questions. The bank records which shift
 * each question came from — but it records it the way the imports happened to
 * write it: `2025-04-08`, `8 Apr`, `8th April 2025`, `02 Apr 2025`, and shifts
 * as "Morning", "Morning Shift" or "Shift 1". Before a paper can be offered,
 * those eight ways of writing one day have to become one day.
 *
 * Three rules, and they are absolute:
 *
 *  - **Only 2025 and 2026.** Nothing older is ever drawn, whatever a date holds.
 *  - **No mixing.** A mock of a shift contains only that shift's questions. If
 *    the bank holds 45 of the 75, the mock is those 45 questions — never 45 of
 *    this paper plus 30 from the nearest date.
 *  - **A paid mock is a real one only once all 75 are held.** Until then the
 *    paper is offered as the part of it that exists, labelled with its count,
 *    and only from dates that can fill at least MIN_MOCK_QUESTIONS questions.
 */

/** Years a real-paper mock may draw from. Nothing before 2025. */
export const REAL_PAPER_YEARS = [2025, 2026] as const;

/**
 * The smallest paper worth sitting: below this a date is listed but cannot be
 * started. 25 is also one full subject's worth of a real paper.
 */
export const MIN_MOCK_QUESTIONS = 25;

/** A real paper runs 75 questions in 180 minutes — two minutes 24 a question. */
export const SECONDS_PER_QUESTION = (MOCK_STRUCTURE.durationSec / MOCK_STRUCTURE.questionsTotal) as number;

export type RealShift = "Morning" | "Evening";

/** The columns this file needs — nothing about the question itself. */
export interface PaperRow {
  id: string;
  year: number;
  session: string;
  exam_date: string | null;
  shift: string | null;
  subject: string;
  type: string;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function isoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 1990 || year > 2100) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * One date, eight spellings. `2025-01-22` (already ISO), `2 Apr`, `21 Jan 2026`,
 * `02 Apr 2025`, `22nd January 2025`. When the text carries no year the question's
 * own `year` column decides — never the clock.
 */
export function parseExamDate(raw: string | null | undefined, year?: number | null): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const written = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?(?:\s*,?\s*(\d{4}))?$/.exec(text);
  if (!written) return null;
  const day = Number(written[1]);
  const month = MONTHS[written[2].toLowerCase()];
  const resolvedYear = written[3] ? Number(written[3]) : Number(year ?? 0);
  if (!month || !resolvedYear) return null;
  return isoDate(resolvedYear, month, day);
}

/** "Morning", "Morning Shift", "Shift 1" are the same shift. */
export function normaliseShift(raw: string | null | undefined): RealShift | null {
  const text = (raw ?? "").toLowerCase();
  if (!text.trim()) return null;
  if (/morning/.test(text)) return "Morning";
  if (/evening/.test(text)) return "Evening";
  if (/shift\s*-?\s*1\b|first\s+shift/.test(text)) return "Morning";
  if (/shift\s*-?\s*2\b|second\s+shift/.test(text)) return "Evening";
  return null;
}

export function paperKey(row: Pick<PaperRow, "year" | "session" | "exam_date" | "shift">): string | null {
  if (!REAL_PAPER_YEARS.includes(row.year as (typeof REAL_PAPER_YEARS)[number])) return null;
  const date = parseExamDate(row.exam_date, row.year);
  const shift = normaliseShift(row.shift);
  if (!date || !shift) return null;
  return `${row.year}|${row.session}|${date}|${shift}`;
}

export interface SubjectCount {
  mcq: number;
  numerical: number;
  total: number;
}

export interface PaperSummary {
  key: string;
  year: number;
  session: string;
  /** ISO, e.g. 2025-04-08. */
  date: string;
  shift: RealShift;
  label: string;
  counts: Record<Subject, SubjectCount>;
  total: number;
  /** 75 − total, floored at zero. */
  missing: number;
  /** True only when every one of the 75 real questions is in the bank. */
  complete: boolean;
  /** True when the paper holds enough of itself to be worth sitting. */
  available: boolean;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function paperLabel(date: string, shift: RealShift): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTH_SHORT[month - 1] ?? ""} ${year} · ${shift}`;
}

function emptyCounts(): Record<Subject, SubjectCount> {
  return SUBJECTS.reduce(
    (acc, subject) => {
      acc[subject] = { mcq: 0, numerical: 0, total: 0 };
      return acc;
    },
    {} as Record<Subject, SubjectCount>,
  );
}

export interface PaperCatalogue {
  papers: PaperSummary[];
  /** Rows of 2025/26 whose date or shift could not be read; never used. */
  undated: number;
}

const SHIFT_ORDER: Record<RealShift, number> = { Morning: 0, Evening: 1 };

function compareByDateAndShift(a: Pick<PaperSummary, "date" | "shift">, b: Pick<PaperSummary, "date" | "shift">): number {
  if (a.date !== b.date) return b.date.localeCompare(a.date);
  return SHIFT_ORDER[a.shift] - SHIFT_ORDER[b.shift];
}

/** Every real paper the bank can name, with what is held of it. */
export function summarisePapers(rows: PaperRow[]): PaperCatalogue {
  const byKey = new Map<
    string,
    { row: Pick<PaperRow, "year" | "session" | "exam_date" | "shift">; counts: Record<Subject, SubjectCount> }
  >();
  let undated = 0;

  for (const row of rows) {
    if (!REAL_PAPER_YEARS.includes(row.year as (typeof REAL_PAPER_YEARS)[number])) continue;
    const key = paperKey(row);
    if (!key) {
      undated += 1;
      continue;
    }
    const subject = SUBJECTS.includes(row.subject as Subject) ? (row.subject as Subject) : null;
    if (!subject) continue;
    const entry = byKey.get(key) ?? { row, counts: emptyCounts() };
    const bucket = entry.counts[subject];
    if (row.type === "NUMERICAL") bucket.numerical += 1;
    else bucket.mcq += 1;
    bucket.total += 1;
    byKey.set(key, entry);
  }

  const papers: PaperSummary[] = [];
  for (const [key, entry] of byKey) {
    const date = parseExamDate(entry.row.exam_date, entry.row.year) as string;
    const shift = normaliseShift(entry.row.shift) as RealShift;
    const total = SUBJECTS.reduce((sum, subject) => sum + entry.counts[subject].total, 0);
    papers.push({
      key,
      year: entry.row.year,
      session: entry.row.session,
      date,
      shift,
      label: paperLabel(date, shift),
      counts: entry.counts,
      total,
      missing: Math.max(0, MOCK_STRUCTURE.questionsTotal - total),
      complete: total >= MOCK_STRUCTURE.questionsTotal,
      available: total >= MIN_MOCK_QUESTIONS,
    });
  }

  papers.sort(compareByDateAndShift);
  return { papers, undated };
}

/** Thrown when a date holds too little of itself to be sat — the route says 400, not 404. */
export class PaperTooSmallError extends RangeError {}

/**
 * Full 75-question replicas come first, ordered by date and shift (newest date
 * first, Morning before Evening). Incomplete dates follow, ordered by how many
 * questions the bank holds (most first), then by date and shift.
 */
export function papersBySize(papers: PaperSummary[]): PaperSummary[] {
  return [...papers].sort((a, b) => {
    if (a.complete !== b.complete) return a.complete ? -1 : 1;
    if (a.complete && b.complete) return compareByDateAndShift(a, b);
    if (b.total !== a.total) return b.total - a.total;
    return compareByDateAndShift(a, b);
  });
}

/** The paper the bank holds most of — the one to point a student at first. */
export function fullestPaper(papers: PaperSummary[]): PaperSummary | null {
  return papersBySize(papers).find((paper) => paper.available) ?? null;
}

export interface PaperMock {
  /** Only questions from this paper, in NTA order: Physics A/B, Chemistry A/B, Mathematics A/B. */
  ids: string[];
  total: number;
  /** True only when the whole paper is in the bank. */
  complete: boolean;
  target: PaperSummary;
  /** The time the paper is worth: 2 min 24 s a question, as NTA runs it. */
  durationSec: number;
  note: string;
}

/**
 * Builds the mock from one paper and no other.
 *
 * A question is used once; a question from another date is never used. When the
 * bank holds all 75, the mock is the paper as it was sat. When it holds fewer,
 * the mock is those questions alone, and `complete` is false so nothing can
 * present it as the original paper.
 */
export function buildPaperMock(rows: PaperRow[], targetKey: string): PaperMock {
  const eligible = rows.filter((row) => REAL_PAPER_YEARS.includes(row.year as (typeof REAL_PAPER_YEARS)[number]));
  const { papers } = summarisePapers(eligible);
  const target = papers.find((paper) => paper.key === targetKey);
  if (!target) {
    throw new RangeError("That paper is not in the bank. Pick one from the list.");
  }
  if (!target.available) {
    throw new PaperTooSmallError(
      `The bank holds only ${target.total} questions from ${target.label}. A date can be sat once it holds at least ${MIN_MOCK_QUESTIONS}.`,
    );
  }

  const own = eligible
    .filter((row) => paperKey(row) === target.key)
    .sort((a, b) => a.id.localeCompare(b.id));

  const ids: string[] = [];
  for (const subject of SUBJECTS) {
    for (const type of ["MCQ", "NUMERICAL"] as const) {
      for (const row of own) {
        if (row.subject !== subject || row.type !== type) continue;
        ids.push(row.id);
      }
    }
  }

  const total = ids.length;
  const complete = total >= MOCK_STRUCTURE.questionsTotal;
  const note = complete
    ? `Full replica: all ${total} questions of ${target.label}, and nothing from any other date.`
    : `${total} of the ${MOCK_STRUCTURE.questionsTotal} questions of ${target.label} are in the bank, and this mock is exactly those ${total} — no question from another date is mixed in. ${target.missing} are still missing, so this is not yet the full paper.`;

  return {
    ids,
    total,
    complete,
    target,
    durationSec: Math.round(total * SECONDS_PER_QUESTION),
    note,
  };
}
