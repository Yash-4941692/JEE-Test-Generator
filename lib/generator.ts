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
): T[] {
  const pool = [...candidates];
  const out: T[] = [];
  const target = Math.min(count, pool.length);

  while (out.length < target) {
    const weights = pool.map((item) => Math.max(0.0001, weightOf(item)));
    const total = sum(weights);
    let r = rand() * total;
    let idx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        idx = i;
        break;
      }
    }
    out.push(pool.splice(idx, 1)[0]);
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

/**
 * Core selection engine. Filters strictly to the chapter allow-list encoded in
 * `pool` (the caller already restricts to selected chapters) and then applies
 * the mode-specific weighting.
 */
export function selectQuestions(
  candidates: PoolQuestion[],
  count: number,
  mode: PaperMode,
  options: { chapterAccuracy?: GenerateRequest["chapterAccuracy"]; rand?: () => number } = {},
): PoolQuestion[] {
  const rand = options.rand ?? Math.random;
  if (count <= 0 || !candidates.length) return [];

  const clusters = clusterCountsOf(candidates);
  const yearSessionUse = new Map<string, number>();
  const diffOrder: Difficulty[] =
    mode === "challenge" ? ["Hard", "Moderate", "Easy"] : ["Moderate", "Hard", "Easy"];

  const baseWeight = (q: PoolQuestion): number => {
    let w = 1;
    const clusterKey = `${q.subject}::${q.concept_cluster || q.chapter}`;
    const freq = clusters.get(clusterKey) ?? 1;

    if (mode === "revision") {
      // Recurring, high-yield concepts: frequency dominates, recency helps.
      w *= 1 + Math.log2(freq + 1) * 2.2;
      w *= q.year >= 2019 ? 1.35 : 1;
    } else if (mode === "challenge") {
      w *= 1 + Math.log2(freq + 1) * 0.6;
    } else if (mode === "weak") {
      const acc = options.chapterAccuracy?.[chapterKey(q.subject, q.chapter)];
      if (acc) {
        // Lowest accuracy chapters get the largest weight.
        w *= 1 + Math.pow((100 - acc.accuracy) / 100, 1.6) * 6;
        if (acc.attempts === 0) w *= 1.4;
      }
    } else {
      w *= 1 + Math.log2(freq + 1) * 0.25;
    }

    // Discourage piling up on a single exam shift.
    const ys = `${q.year}-${q.session}`;
    const used = yearSessionUse.get(ys) ?? 0;
    w *= Math.pow(0.3, Math.max(0, used - 1));
    return w;
  };

  const selectFrom = (items: PoolQuestion[], n: number): PoolQuestion[] => {
    const picked = weightedSample(items, n, baseWeight, rand);
    for (const q of picked) {
      const ys = `${q.year}-${q.session}`;
      yearSessionUse.set(ys, (yearSessionUse.get(ys) ?? 0) + 1);
    }
    return picked;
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
    const pickedBatch = selectFrom(subset, Math.min(need, subset.length));
    pickedBatch.forEach((q) => {
      remaining.delete(q.id);
      picked.push(q);
    });
  }

  if (picked.length < count) {
    const rest = takeRemaining();
    const batch = selectFrom(rest, count - picked.length);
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
  const requested = typed ? Math.max(0, (req.mcq ?? 0) + (req.numerical ?? 0)) : req.count;

  const perSubjectCounts = typed ? {} : distributeCount(req.count, req.subjects);
  const mcqPerSubject = typed ? distributeCount(req.mcq ?? 0, req.subjects) : {};
  const numericalPerSubject = typed ? distributeCount(req.numerical ?? 0, req.subjects) : {};

  const out: PoolQuestion[] = [];

  for (const subject of req.subjects) {
    const subjectPool = pool.filter((q) => q.subject === subject);
    const opts = { chapterAccuracy: req.chapterAccuracy, rand };

    if (typed) {
      // Each section keeps its own MCQ block and integer block, the way the
      // real JEE Main paper is laid out.
      out.push(
        ...selectQuestions(subjectPool.filter((q) => q.type === "MCQ"), mcqPerSubject[subject] ?? 0, req.mode, opts),
      );
      out.push(
        ...selectQuestions(
          subjectPool.filter((q) => q.type === "NUMERICAL"),
          numericalPerSubject[subject] ?? 0,
          req.mode,
          opts,
        ),
      );
    } else {
      out.push(...selectQuestions(subjectPool, perSubjectCounts[subject] ?? 0, req.mode, opts));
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
    const mcqs = selectQuestions(
      subjectPool.filter((q) => q.type === "MCQ"),
      MOCK_STRUCTURE.mcqPerSubject,
      "practice",
      { rand },
    );
    const numerics = selectQuestions(
      subjectPool.filter((q) => q.type === "NUMERICAL"),
      MOCK_STRUCTURE.numericalPerSubject,
      "practice",
      { rand },
    );
    // NTA order: MCQs then numericals within each subject.
    questions.push(...[...mcqs].sort((a, b) => a.year - b.year), ...[...numerics].sort((a, b) => a.year - b.year));
  }

  const isPartial = questions.length < MOCK_STRUCTURE.questionsTotal;
  return { questions, availability, isPartial, canLaunchFull };
}
