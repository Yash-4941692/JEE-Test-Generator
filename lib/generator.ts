import type {
  Difficulty,
  MockSetupSubjectAvailability,
  PaperMode,
  QuestionType,
  Session,
  Subject,
} from "./types";
import { SUBJECTS } from "./types";
import { mulberry32, sum } from "./utils";
import { chapterKey } from "./types";

/** Minimal question shape needed for selection (keeps pool fetches small). */
export interface PoolQuestion {
  id: string;
  subject: Subject;
  chapter: string;
  type: QuestionType;
  difficulty: Difficulty;
  year: number;
  session: Session;
  concept_cluster: string;
}

/**
 * Nobody gets more than this many questions in one paper, whatever the request
 * says. Thieves work at scale; a student of JEE Main works in 75s and 90s.
 */
export const MAX_PAPER_QUESTIONS = 150;

export interface GenerateRequest {
  pool: PoolQuestion[];
  subjects: Subject[];
  /** total question count across all subjects (ignored when mcq/numerical are given) */
  count: number;
  /** explicit mix: how many MCQs and how many integer-type questions */
  mcq?: number;
  numerical?: number;
  mode: PaperMode;
  /** map of `Subject::Chapter` -> accuracy percent (0-100) */
  chapterAccuracy?: Record<string, { accuracy: number; attempts: number }>;
  /** exam years to draw from; omitted or empty means every year */
  years?: number[];
  seed?: number;
  /** Ceiling for this draw. Owners pass Infinity; everyone else gets 150. */
  cap?: number;
}

/**
 * Restrict a pool to the chosen exam years. An empty or missing list means "all
 * years", never "no questions" — the picker refuses to switch off the last year,
 * and a configuration that silently produced an empty paper would be worse than
 * a filter that forgot itself.
 */
export function filterPoolByYears(pool: PoolQuestion[], years?: number[] | null): PoolQuestion[] {
  if (!years || years.length === 0) return pool;
  const keep = new Set(years);
  return pool.filter((q) => keep.has(q.year));
}

const DIFFICULTY_TARGETS: Record<PaperMode, Record<Difficulty, number>> = {
  revision: { Easy: 0.35, Moderate: 0.45, Hard: 0.2 },
  practice: { Easy: 0.35, Moderate: 0.45, Hard: 0.2 },
  challenge: { Easy: 0.05, Moderate: 0.3, Hard: 0.65 },
  weak: { Easy: 0.3, Moderate: 0.45, Hard: 0.25 },
};

export function distributeCount(total: number, subjects: Subject[]): Record<string, number> {
  const out: Recordable = {};
  subjects.forEach((s) => (out[s] = 0));
  if (!subjects.length) return out;
  const base = Math.floor(total / subjects.length);
  let remainder = total - base * subjects.length;
  for (const s of subjects) {
    out[s] = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
  }
  return out;
}

type Recordable = Record<string, number>;

function weightedSample<T>(
  candidates: T[],
  count: number,
  weightOf: (item: T) => number,
  rand: () => number,
  onPick?: (item: T) => void,
): T[] {
  const pool = [...candidates];
  const out: T[] = [];
  const target = Math.min(count, pool.length);

  while (out.length < target) {
    const weights = pool.map((item) => Math.max(0, weightOf(item)));
    const total = sum(weights);
    if (total <= 0) break;
    let r = rand() * total;
    let idx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        idx = i;
        break;
      }
    }
    const chosen = pool.splice(idx, 1)[0];
    onPick?.(chosen);
    out.push(chosen);
  }
  return out;
}

function clusterCountsOf(items: PoolQuestion[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const q of items) {
    const key = `${q.subject}::${q.concept_cluster || q.chapter}`;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return map;
}

/**
 * Recent-trend score per chapter: the latest three exam years in scope carry
 * full weight (1.0), the three years before them carry 0.25, and older years
 * carry 0.05. That keeps a surge in recent shifts (e.g. Units & Measurements)
 * proportional even when an older chapter happens to have lots of 2002–2015
 * rows in the bank.
 */
function computeChapterTrend(pool: PoolQuestion[]): { trend: Map<string, number>; recentStart: number } {
  const trend = new Map<string, number>();
  if (!pool.length) return { trend, recentStart: 0 };
  let maxYear = 0;
  for (const q of pool) if (q.year > maxYear) maxYear = q.year;
  const recentStart = maxYear - 2;
  for (const q of pool) {
    const recency = q.year >= recentStart ? 1 : q.year >= recentStart - 3 ? 0.25 : 0.05;
    trend.set(q.chapter, (trend.get(q.chapter) ?? 0) + recency);
  }
  return { trend, recentStart };
}

function quotaFor(count: number, targets: Record<Difficulty, number>): Record<Difficulty, number> {
  const q = {
    Easy: Math.round(count * targets.Easy),
    Moderate: Math.round(count * targets.Moderate),
    Hard: Math.round(count * targets.Hard),
  };
  let diff = count - (q.Easy + q.Moderate + q.Hard);
  const order: Difficulty[] =
    targets.Hard >= targets.Easy ? ["Hard", "Moderate", "Easy"] : ["Moderate", "Hard", "Easy"];
  let i = 0;
  while (diff !== 0 && i < 30) {
    const d = order[i % order.length];
    if (diff > 0) {
      q[d] += 1;
      diff -= 1;
    } else if (q[d] > 0) {
      q[d] -= 1;
      diff += 1;
    }
    i += 1;
  }
  return q;
}

export interface SelectQuestionsOptions {
  chapterAccuracy?: GenerateRequest["chapterAccuracy"];
  rand?: () => number;
  /** Full subject pool (MCQ + Numerical combined) so trend shares stay accurate across typed blocks. */
  trendPool?: PoolQuestion[];
  /** Total questions drawn for this subject in the paper (e.g. 25 in Sunday mock). */
  subjectTotal?: number;
  /** Shared per-chapter counter across MCQ and Numerical blocks of the same subject. */
  pickedByChapter?: Map<string, number>;
}

/**
 * Core selection engine. Filters strictly to the chapter allow-list encoded in
 * `pool` (the caller already restricts to selected chapters), weights chapters by
 * recent exam trends, and enforces per-chapter caps so a low-weightage chapter
 * cannot crowd out high-yield chapters inside a single paper.
 */
export function selectQuestions(
  candidates: PoolQuestion[],
  count: number,
  mode: PaperMode,
  options: SelectQuestionsOptions = {},
): PoolQuestion[] {
  const rand = options.rand ?? Math.random;
  if (count <= 0 || !candidates.length) return [];

  const trendSource = options.trendPool && options.trendPool.length > 0 ? options.trendPool : candidates;
  const { trend, recentStart } = computeChapterTrend(trendSource);
  const chaptersInCandidates = new Set(candidates.map((q) => q.chapter));
  const chapterSubject = new Map<string, Subject>();
  for (const q of trendSource) if (!chapterSubject.has(q.chapter)) chapterSubject.set(q.chapter, q.subject);

  const chapterScore = new Map<string, number>();
  const scoreChapters = options.trendPool && options.trendPool.length > 0 ? new Set(trendSource.map((q) => q.chapter)) : chaptersInCandidates;
  for (const chapter of scoreChapters) {
    let score = Math.max(0.05, trend.get(chapter) ?? 0.05);
    if (mode === "weak" && options.chapterAccuracy) {
      const subj = chapterSubject.get(chapter) ?? candidates[0].subject;
      const acc = options.chapterAccuracy[chapterKey(subj, chapter)];
      if (acc) {
        score *= 1 + Math.pow((100 - acc.accuracy) / 100, 1.6) * 6;
        if (acc.attempts === 0) score *= 1.4;
      }
    }
    chapterScore.set(chapter, score);
  }

  let totalScore = 0;
  for (const score of chapterScore.values()) totalScore += score;
  const effectiveTotal = options.subjectTotal ?? count;

  const expectedByChapter = new Map<string, number>();
  const capByChapter = new Map<string, number>();
  for (const chapter of chaptersInCandidates) {
    const score = chapterScore.get(chapter) ?? 0.05;
    const expected = totalScore > 0 ? effectiveTotal * (score / totalScore) : effectiveTotal / chaptersInCandidates.size;
    expectedByChapter.set(chapter, expected);
    const cap =
      chaptersInCandidates.size <= 1
        ? effectiveTotal
        : mode === "weak"
          ? Math.max(2, Math.ceil(expected * 1.8 + 1))
          : Math.max(1, Math.ceil(expected + Math.max(0.5, expected * 0.35)));
    capByChapter.set(chapter, cap);
  }

  const pickedByChapter = options.pickedByChapter ?? new Map<string, number>();
  const clusters = clusterCountsOf(candidates);
  const yearSessionUse = new Map<string, number>();
  const diffOrder: Difficulty[] =
    mode === "challenge" ? ["Hard", "Moderate", "Easy"] : ["Moderate", "Hard", "Easy"];

  const intraWeight = (q: PoolQuestion): number => {
    const clusterKey = `${q.subject}::${q.concept_cluster || q.chapter}`;
    const freq = clusters.get(clusterKey) ?? 1;
    let w = 1;
    if (mode === "revision") {
      w *= 1 + Math.log2(freq + 1) * 1.6;
      w *= q.year >= recentStart ? 1.8 : q.year >= recentStart - 3 ? 1.25 : 1;
    } else if (mode === "challenge") {
      w *= 1 + Math.log2(freq + 1) * 0.5;
      w *= q.year >= recentStart ? 1.2 : 1;
    } else {
      w *= 1 + Math.log2(freq + 1) * 0.2;
      w *= q.year >= recentStart ? 1.7 : q.year >= recentStart - 3 ? 1.2 : 1;
    }
    return w;
  };

  const selectFrom = (items: PoolQuestion[], n: number, respectCap: boolean): PoolQuestion[] => {
    if (n <= 0 || !items.length) return [];
    const baseIntraById = new Map<string, number>();
    const chapterIntraSum = new Map<string, number>();
    for (const q of items) {
      const iw = intraWeight(q);
      baseIntraById.set(q.id, iw);
      chapterIntraSum.set(q.chapter, (chapterIntraSum.get(q.chapter) ?? 0) + iw);
    }

    const weightOf = (q: PoolQuestion): number => {
      const used = pickedByChapter.get(q.chapter) ?? 0;
      const cap = capByChapter.get(q.chapter) ?? effectiveTotal;
      if (respectCap && used >= cap) return 0;

      const score = chapterScore.get(q.chapter) ?? 0.05;
      const expected = expectedByChapter.get(q.chapter) ?? 1;
      let cw = score;
      if (used < expected) {
        const deficit = (expected - used) / Math.max(0.5, expected);
        cw *= 1 + deficit * 1.2;
      } else {
        const over = used - Math.max(1, Math.round(expected)) + 1;
        cw *= Math.pow(0.15, over);
      }

      const norm = Math.max(0.0001, chapterIntraSum.get(q.chapter) ?? 1);
      const iw = baseIntraById.get(q.id) ?? 1;
      const ys = `${q.year}-${q.session}`;
      const shiftPenalty = Math.pow(0.3, Math.max(0, (yearSessionUse.get(ys) ?? 0) - 1));
      return (cw * iw * shiftPenalty) / norm;
    };

    return weightedSample(items, n, weightOf, rand, (chosen) => {
      const ys = `${chosen.year}-${chosen.session}`;
      yearSessionUse.set(ys, (yearSessionUse.get(ys) ?? 0) + 1);
      pickedByChapter.set(chosen.chapter, (pickedByChapter.get(chosen.chapter) ?? 0) + 1);
      const iw = baseIntraById.get(chosen.id) ?? 1;
      chapterIntraSum.set(chosen.chapter, Math.max(0, (chapterIntraSum.get(chosen.chapter) ?? 0) - iw));
    });
  };

  const picked: PoolQuestion[] = [];
  const remaining = new Set(candidates.map((q) => q.id));
  const takeRemaining = () => candidates.filter((q) => remaining.has(q.id));

  const quotas = quotaFor(count, DIFFICULTY_TARGETS[mode]);

  for (const difficulty of diffOrder) {
    const need = quotas[difficulty];
    if (need <= 0) continue;
    const subset = takeRemaining().filter((q) => q.difficulty === difficulty);
    if (!subset.length) continue;
    const pickedBatch = selectFrom(subset, Math.min(need, subset.length), true);
    pickedBatch.forEach((q) => {
      remaining.delete(q.id);
      picked.push(q);
    });
  }

  if (picked.length < count) {
    const rest = takeRemaining();
    const batch = selectFrom(rest, count - picked.length, true);
    batch.forEach((q) => {
      remaining.delete(q.id);
      picked.push(q);
    });
  }

  // Only relax per-chapter caps if the selected chapters genuinely cannot fill `count` otherwise.
  if (picked.length < count) {
    const rest = takeRemaining();
    const batch = selectFrom(rest, count - picked.length, false);
    batch.forEach((q) => {
      remaining.delete(q.id);
      picked.push(q);
    });
  }

  // Present in a natural mixed order.
  const shuffled = [...picked];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, count);
}

export interface GeneratedSelection {
  questions: PoolQuestion[];
  requested: number;
  delivered: number;
  perSubject: Record<string, number>;
  shortfall: number;
}

export function generatePaper(req: GenerateRequest): GeneratedSelection {
  const rand = mulberry32(req.seed ?? Math.floor(Math.random() * 1_000_000));
  const pool = filterPoolByYears(req.pool, req.years);
  const typed = req.mcq !== undefined || req.numerical !== undefined;
  const wanted = typed ? Math.max(0, (req.mcq ?? 0) + (req.numerical ?? 0)) : req.count;
  // The 150 ceiling is for students. The owner asked to draw as many as they
  // like, so the cap is a parameter rather than a constant.
  const cap = req.cap ?? MAX_PAPER_QUESTIONS;
  const requested = Number.isFinite(cap) ? Math.min(wanted, cap) : wanted;

  // A hand-crafted request may ask for 400, but the ceiling holds and the split
  // between sections is scaled down rather than truncated.
  const scale = Number.isFinite(cap) && wanted > cap ? cap / wanted : 1;
  const mcqWanted = Math.min(req.mcq ?? 0, Math.round((req.mcq ?? 0) * scale));
  const numericalWanted = Math.min(req.numerical ?? 0, Math.max(0, requested - mcqWanted));

  const perSubjectCounts = typed ? {} : distributeCount(requested, req.subjects);
  const mcqPerSubject = typed ? distributeCount(mcqWanted, req.subjects) : {};
  const numericalPerSubject = typed ? distributeCount(numericalWanted, req.subjects) : {};

  const out: PoolQuestion[] = [];

  for (const subject of req.subjects) {
    const subjectPool = pool.filter((q) => q.subject === subject);
    const pickedByChapter = new Map<string, number>();

    if (typed) {
      const mcqPool = subjectPool.filter((q) => q.type === "MCQ");
      const numPool = subjectPool.filter((q) => q.type === "NUMERICAL");
      const mcqCount = mcqPerSubject[subject] ?? 0;
      const numCount = numericalPerSubject[subject] ?? 0;
      const subjectTotal = Math.min(mcqCount, mcqPool.length) + Math.min(numCount, numPool.length);
      const opts: SelectQuestionsOptions = {
        chapterAccuracy: req.chapterAccuracy,
        rand,
        trendPool: subjectPool,
        subjectTotal,
        pickedByChapter,
      };
      // Each section keeps its own MCQ block and integer block, the way the
      // real JEE Main paper is laid out.
      out.push(...selectQuestions(mcqPool, mcqCount, req.mode, opts));
      out.push(...selectQuestions(numPool, numCount, req.mode, opts));
    } else {
      const count = perSubjectCounts[subject] ?? 0;
      const opts: SelectQuestionsOptions = {
        chapterAccuracy: req.chapterAccuracy,
        rand,
        trendPool: subjectPool,
        subjectTotal: Math.min(count, subjectPool.length),
        pickedByChapter,
      };
      out.push(...selectQuestions(subjectPool, count, req.mode, opts));
    }
  }

  const perSubject: Record<string, number> = {};
  for (const s of SUBJECTS) perSubject[s] = out.filter((q) => q.subject === s).length;

  return {
    questions: out,
    requested,
    delivered: out.length,
    perSubject,
    shortfall: Math.max(0, requested - out.length),
  };
}

/** Per-subject, per-type availability for a set of chapter keys. */
export function typeAvailability(
  counts: Array<{ subject: string; chapter: string; mcq: number; numerical: number }>,
  selectedKeys: string[],
): Record<string, { mcq: number; numerical: number }> {
  const out: Record<string, { mcq: number; numerical: number }> = {};
  const keys = new Set(selectedKeys);
  for (const row of counts) {
    if (!keys.has(`${row.subject}::${row.chapter}`)) continue;
    const entry = out[row.subject] ?? { mcq: 0, numerical: 0 };
    entry.mcq += row.mcq;
    entry.numerical += row.numerical;
    out[row.subject] = entry;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sunday full-length mock: 25 per subject = 20 MCQ + 5 Numerical
// ---------------------------------------------------------------------------

export const MOCK_STRUCTURE = {
  mcqPerSubject: 20,
  numericalPerSubject: 5,
  durationSec: 3 * 60 * 60,
  questionsTotal: 75,
  marksTotal: 300,
} as const;

export function computeMockAvailability(pool: PoolQuestion[], subjects: Subject[]): MockSetupSubjectAvailability[] {
  return subjects.map((subject) => {
    const forSubject = pool.filter((q) => q.subject === subject);
    const mcqAvailable = forSubject.filter((q) => q.type === "MCQ").length;
    const numericalAvailable = forSubject.filter((q) => q.type === "NUMERICAL").length;
    return {
      subject,
      chapterCount: new Set(forSubject.map((q) => q.chapter)).size,
      mcqAvailable,
      mcqRequired: MOCK_STRUCTURE.mcqPerSubject,
      numericalAvailable,
      numericalRequired: MOCK_STRUCTURE.numericalPerSubject,
      enough: mcqAvailable >= MOCK_STRUCTURE.mcqPerSubject && numericalAvailable >= MOCK_STRUCTURE.numericalPerSubject,
    };
  });
}

export interface MockSelection {
  questions: PoolQuestion[];
  availability: MockSetupSubjectAvailability[];
  isPartial: boolean;
  canLaunchFull: boolean;
}

export function buildMockSelection(
  pool: PoolQuestion[],
  subjects: Subject[],
  options: { allowPartial: boolean; seed?: number; markPartial?: boolean; years?: number[] } = {
    allowPartial: false,
  },
): MockSelection {
  const rand = mulberry32(options.seed ?? Math.floor(Math.random() * 1_000_000));
  const scoped = filterPoolByYears(pool, options.years);
  const availability = computeMockAvailability(scoped, subjects);
  const canLaunchFull = availability.every((a) => a.enough);

  if (!canLaunchFull && !options.allowPartial) {
    return { questions: [], availability, isPartial: false, canLaunchFull: false };
  }

  const questions: PoolQuestion[] = [];
  for (const subject of subjects) {
    const subjectPool = scoped.filter((q) => q.subject === subject);
    const mcqPool = subjectPool.filter((q) => q.type === "MCQ");
    const numPool = subjectPool.filter((q) => q.type === "NUMERICAL");
    const pickedByChapter = new Map<string, number>();
    const subjectTotal =
      Math.min(MOCK_STRUCTURE.mcqPerSubject, mcqPool.length) +
      Math.min(MOCK_STRUCTURE.numericalPerSubject, numPool.length);
    const opts: SelectQuestionsOptions = {
      rand,
      trendPool: subjectPool,
      subjectTotal,
      pickedByChapter,
    };

    const mcqs = selectQuestions(mcqPool, MOCK_STRUCTURE.mcqPerSubject, "practice", opts);
    const numerics = selectQuestions(numPool, MOCK_STRUCTURE.numericalPerSubject, "practice", opts);
    // NTA order: MCQs then numericals within each subject.
    questions.push(...[...mcqs].sort((a, b) => a.year - b.year), ...[...numerics].sort((a, b) => a.year - b.year));
  }

  const isPartial = questions.length < MOCK_STRUCTURE.questionsTotal;
  return { questions, availability, isPartial, canLaunchFull };
}

/**
 * Availability for the mock setup screen, computed from the pre-aggregated
 * `chapter_year_counts` table instead of the questions themselves.
 *
 * The setup page only needs to know "are there enough MCQs and integer questions
 * in these chapters for this year window" — downloading the pool to answer that
 * was the reason the whole bank ended up in the browser.
 */
export function mockAvailabilityFromCounts(
  counts: Array<{ subject: string; chapter: string; year: number; mcq: number; numerical: number }>,
  selectedKeys: string[],
  subjects: Subject[],
  years?: number[] | null,
): MockSetupSubjectAvailability[] {
  const keys = new Set(selectedKeys);
  const keepYear = years && years.length ? new Set(years) : null;

  return subjects.map((subject) => {
    let mcqAvailable = 0;
    let numericalAvailable = 0;
    const chapters = new Set<string>();

    for (const row of counts) {
      if (row.subject !== subject) continue;
      if (!keys.has(`${row.subject}::${row.chapter}`)) continue;
      if (keepYear && !keepYear.has(row.year)) continue;
      mcqAvailable += row.mcq;
      numericalAvailable += row.numerical;
      if (row.mcq + row.numerical > 0) chapters.add(row.chapter);
    }

    return {
      subject,
      chapterCount: chapters.size,
      mcqAvailable,
      mcqRequired: MOCK_STRUCTURE.mcqPerSubject,
      numericalAvailable,
      numericalRequired: MOCK_STRUCTURE.numericalPerSubject,
      enough:
        mcqAvailable >= MOCK_STRUCTURE.mcqPerSubject && numericalAvailable >= MOCK_STRUCTURE.numericalPerSubject,
    };
  });
}

/** How many questions a partial mock would actually contain. */
export function mockPartialSize(availability: MockSetupSubjectAvailability[]): number {
  return availability.reduce(
    (total, a) => total + Math.min(a.mcqAvailable, a.mcqRequired) + Math.min(a.numericalAvailable, a.numericalRequired),
    0,
  );
}
