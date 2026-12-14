import { MOCK_STRUCTURE } from "./generator";
import { SUBJECTS, type Subject } from "./types";

/**
 * A mock that is a real paper.
 *
 * JEE Main 2025 and 2026 were held in January and April, two shifts a day, and
 * every shift is its own paper of 75 questions. The bank records which shift each
 * question came from — but it records it the way the imports happened to write
 * it: `2025-04-08`, `8 Apr`, `8th April 2025`, `02 Apr 2025`, and shifts as
 * "Morning", "Morning Shift" or "Shift 1". Before a paper can be reassembled,
 * those eight ways of writing one date have to become one date.
 *
 * Two things this file promises:
 *
 *  - **Only 2025 and 2026.** The owner's rule: nothing older may appear in these
 *    mocks, however thin a date is.
 *  - **Never a wrong paper.** If the bank holds 22 of the 75 questions from a
 *    shift, the mock is not silently presented as that paper: it is built with
 *    those 22 in place and the rest drawn from the nearest dates, and both the
 *    count and the reason travel back with it.
 */

/** Years a real-paper mock may draw from. Nothing before 2025. */
export const REAL_PAPER_YEARS = [2025, 2026] as const;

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

function isComplete(counts: Record<Subject, SubjectCount>): boolean {
  return SUBJECTS.every(
    (subject) =>
      counts[subject].mcq >= MOCK_STRUCTURE.mcqPerSubject &&
      counts[subject].numerical >= MOCK_STRUCTURE.numericalPerSubject,
  );
}

export interface PaperCatalogue {
  papers: PaperSummary[];
  /** Rows of 2025/26 whose date or shift could not be read; usable as filler only. */
  undated: number;
}

/** Every real paper the bank can name, newest first, with what is held of it. */
export function summarisePapers(rows: PaperRow[]): PaperCatalogue {
  const byKey = new Map<string, { row: Pick<PaperRow, "year" | "session" | "exam_date" | "shift">; counts: Record<Subject, SubjectCount> }>();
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
      complete: isComplete(entry.counts),
    });
  }

  papers.sort((a, b) => (a.date === b.date ? a.shift.localeCompare(b.shift) : b.date.localeCompare(a.date)));
  return { papers, undated };
}

/** How far a paper is from the one the student asked for. Smaller is nearer. */
function proximity(target: PaperSummary, other: PaperSummary): number {
  if (other.key === target.key) return 0;
  const sameYear = other.year === target.year;
  const sameSession = other.session === target.session;
  if (sameYear && sameSession) return 1;
  if (sameYear) return 2;
  if (sameSession) return 3;
  return 4;
}

function daysApart(a: string, b: string): number {
  const left = Date.parse(`${a}T00:00:00Z`);
  const right = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(left) || Number.isNaN(right)) return 0;
  return Math.abs(left - right) / 86_400_000;
}

/** Nearest papers first: same session of the same year, then the rest, by date. */
export function papersByProximity(target: PaperSummary, papers: PaperSummary[]): PaperSummary[] {
  return [...papers].sort((a, b) => {
    const tier = proximity(target, a) - proximity(target, b);
    if (tier !== 0) return tier;
    const gap = daysApart(target.date, a.date) - daysApart(target.date, b.date);
    if (gap !== 0) return gap;
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.shift.localeCompare(b.shift);
  });
}

export interface RealMock {
  /** The 75 ids, in NTA order: Physics A/B, Chemistry A/B, Mathematics A/B. */
  ids: string[];
  total: number;
  /** How many of them really are from the paper the student picked. */
  fromTarget: number;
  /** True only when the whole paper was in the bank. */
  exact: boolean;
  target: PaperSummary;
  /** The paper the bank holds the most of — what to suggest when the target is thin. */
  closest: PaperSummary | null;
  note: string;
}

/**
 * Builds the mock.
 *
 * Slots are filled per subject: 20 MCQs then 5 numericals, each taken from the
 * nearest paper that still has an unused question of that kind. The target paper
 * is always first, so a paper that is 22/75 in the bank puts all 22 in the places
 * they actually occupied on the day, and only the holes are filled.
 */
export function buildRealMock(rows: PaperRow[], targetKey: string): RealMock {
  const eligible = rows.filter((row) => REAL_PAPER_YEARS.includes(row.year as (typeof REAL_PAPER_YEARS)[number]));
  const { papers } = summarisePapers(eligible);
  const target = papers.find((paper) => paper.key === targetKey);
  if (!target) {
    throw new RangeError("That paper is not in the bank. Pick one from the list.");
  }

  // Questions by paper, and the ones whose date could not be read kept as a last resort.
  const byKey = new Map<string, PaperRow[]>();
  const undated: PaperRow[] = [];
  for (const row of eligible) {
    const key = paperKey(row);
    if (!key) {
      undated.push(row);
      continue;
    }
    const list = byKey.get(key) ?? [];
    list.push(row);
    byKey.set(key, list);
  }

  const order = papersByProximity(target, papers);
  const ordered: PaperRow[] = [];
  for (const paper of order) {
    const list = byKey.get(paper.key) ?? [];
    ordered.push(...[...list].sort((a, b) => a.id.localeCompare(b.id)));
  }
  ordered.push(...[...undated].sort((a, b) => a.id.localeCompare(b.id)));

  const targetIds = new Set((byKey.get(target.key) ?? []).map((row) => row.id));
  const used = new Set<string>();
  const ids: string[] = [];

  const take = (subject: Subject, type: string, count: number) => {
    let taken = 0;
    for (const row of ordered) {
      if (taken >= count) break;
      if (row.subject !== subject || row.type !== type || used.has(row.id)) continue;
      used.add(row.id);
      ids.push(row.id);
      taken += 1;
    }
    return taken;
  };

  for (const subject of SUBJECTS) {
    const mcq = take(subject, "MCQ", MOCK_STRUCTURE.mcqPerSubject);
    const numerical = take(subject, "NUMERICAL", MOCK_STRUCTURE.numericalPerSubject);
    // A subject short of numericals still gets its 25: better a 21-question
    // Section A than a 22-question paper with a hole in it.
    const shortfall = MOCK_STRUCTURE.mcqPerSubject + MOCK_STRUCTURE.numericalPerSubject - mcq - numerical;
    if (shortfall > 0) {
      if (numerical < MOCK_STRUCTURE.numericalPerSubject) take(subject, "MCQ", shortfall);
      else take(subject, "NUMERICAL", shortfall);
    }
  }

  const fromTarget = ids.filter((id) => targetIds.has(id)).length;
  const total = ids.length;
  const exact = total === MOCK_STRUCTURE.questionsTotal && fromTarget === total;

  // "Closest" means the most complete paper in the bank, which is what a student
  // asking "what can you actually give me?" needs to hear.
  const closest =
    [...papers]
      .filter((paper) => paper.key !== target.key)
      .sort((a, b) => b.total - a.total || daysApart(target.date, a.date) - daysApart(target.date, b.date))[0] ?? null;

  const note = exact
    ? `Exact paper: all ${total} questions from ${target.label}.`
    : `The bank holds ${fromTarget} of the 75 questions from ${target.label}. The other ${
        total - fromTarget
      } come from the nearest 2025–2026 papers, never from an older year.${
        closest ? ` The most complete paper in the bank is ${closest.label} (${closest.total}/75).` : ""
      }`;

  return { ids, total, fromTarget, exact, target, closest, note };
}
