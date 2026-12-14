import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "./supabase/admin";
import { assessStatement } from "./question-quality";
import {
  MAX_PAPER_QUESTIONS,
  buildMockSelection,
  filterPoolByYears,
  generatePaper,
  mockAvailabilityFromCounts,
  type GeneratedSelection,
  type MockSelection,
  type PoolQuestion,
} from "./generator";
import { SUBJECTS, type PaperMode, type Subject } from "./types";
import {
  REAL_PAPER_YEARS,
  buildPaperMock,
  summarisePapers,
  type PaperCatalogue,
  type PaperMock,
  type PaperRow,
} from "./exam-paper";

/**
 * Choosing the questions for a paper — on the server, and only the ones chosen.
 *
 * The browser used to download every question in the selected chapters (with its
 * full text) and pick 25 of them locally. That is both slow and, at scale, an
 * open door: the whole bank arrived in one response and the answer to "can
 * someone take our questions?" was "yes, open the network tab".
 *
 * Now the server does what the user asked for in words: index the bank by
 * subject · chapter · year, keep only the numbers (ids) that match the request,
 * pick the required count at random *within the right ranges*, and send back
 * exactly those questions — 25, 75, 80 or 100, never the pool.
 *
 * A hard ceiling applies to every request: nobody can ask this endpoint for more
 * than MAX_QUESTIONS, whether they use the site or craft the request by hand.
 */

export const MAX_QUESTIONS = 150;

export interface SelectRequest {
  /** `Subject::Chapter` keys the user selected. */
  keys: string[];
  years?: number[] | null;
  target: "paper" | "mock";
  /** paper */
  mode?: PaperMode;
  count?: number;
  mcq?: number;
  numerical?: number;
  chapterAccuracy?: Record<string, { accuracy: number; attempts: number }>;
  /**
   * Set by the route when the caller is an administrator. Never read from the
   * request body: it decides whether the ceiling applies.
   */
  unlimited?: boolean;
  /**
   * Question ids this reader has already been given in recent papers. The draw
   * prefers everything outside this set, so a second paper does not hand back
   * the questions the first one just used.
   */
  avoid?: string[];
  /** mock */
  allowPartial?: boolean;
  /** Deterministic runs for tests; omitted in production. */
  seed?: number;
}

export interface PaperSelectResult {
  target: "paper";
  ids: string[];
  requested: number;
  delivered: number;
  perSubject: Record<string, number>;
  shortfall: number;
  /** Questions in scope dropped because their text did not survive the PDF. */
  excluded: number;
  /** Questions still in this paper that appeared in a recent one. */
  reused: number;
  /** Question ids withheld because they were used recently. */
  avoided: number;
  cappedAt: number;
}

export interface MockSelectResult {
  target: "mock";
  ids: string[];
  isPartial: boolean;
  canLaunchFull: boolean;
  availability: MockSelection["availability"];
  excluded: number;
  cappedAt: number;
}

interface Row {
  id: string;
  subject: Subject;
  chapter: string;
  type: "MCQ" | "NUMERICAL";
  difficulty: "Easy" | "Moderate" | "Hard";
  year: number;
  session: "Session 1" | "Session 2";
  concept_cluster: string | null;
  statement_latex: string | null;
}

const PAGE = 1000;

/**
 * Whether a statement is readable never changes for a given id, and the check is
 * the expensive part of a large request. Remember it per warm instance.
 */
const readableCache = new Map<string, boolean>();

function readable(row: Row): boolean {
  const cached = readableCache.get(row.id);
  if (cached !== undefined) return cached;
  const ok = assessStatement(row.statement_latex).length === 0;
  if (readableCache.size > 60_000) readableCache.clear();
  readableCache.set(row.id, ok);
  return ok;
}

export function scopeFromKeys(keys: string[]): { subjects: string[]; chapters: string[]; set: Set<string> } {
  const set = new Set<string>();
  const subjects = new Set<string>();
  const chapters = new Set<string>();
  for (const key of keys) {
    const [subject, ...rest] = key.split("::");
    const chapter = rest.join("::").trim();
    if (!subject || !chapter) continue;
    set.add(`${subject}::${chapter}`);
    subjects.add(subject);
    chapters.add(chapter);
  }
  return { subjects: [...subjects], chapters: [...chapters], set };
}

async function loadScope(
  client: SupabaseClient,
  keys: string[],
): Promise<{ rows: PoolQuestion[]; excluded: number }> {
  const { subjects, chapters, set } = scopeFromKeys(keys);
  if (!set.size) return { rows: [], excluded: 0 };

  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from("questions")
      .select(
        "id,subject,chapter,type,difficulty,year,session,concept_cluster,statement_latex",
      )
      .in("subject", subjects)
      .in("chapter", chapters)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGE) break;
  }

  const inScope = rows.filter((row) => set.has(`${row.subject}::${row.chapter}`));
  const usable = inScope.filter((row) => readable(row));

  return {
    rows: usable.map((row) => ({
      id: row.id,
      subject: row.subject,
      chapter: row.chapter,
      type: row.type,
      difficulty: row.difficulty,
      year: row.year,
      session: row.session,
      concept_cluster: row.concept_cluster ?? "",
    })),
    excluded: inScope.length - usable.length,
  };
}

/**
 * `questions` is no longer readable with the anon key — the whole point of the
 * lock-down — so selection reads it with the service key, on the server, and
 * hands the browser only the ids it chose.
 */
function client(): SupabaseClient {
  return createAdminClient();
}


/**
 * A reader's second paper should not be their first paper shuffled.
 *
 * Draw from the questions they have not seen; only fall back to repeats when
 * the chapters in scope genuinely cannot fill the paper otherwise. `reused`
 * says how many of the delivered questions had to be repeats, so the paper can
 * admit it out loud instead of pretending the draw was fresh.
 */
export function drawPreferringFresh<Q extends { id: string }, S extends { questions: Q[]; delivered: number }>(
  scope: Q[],
  avoid: Set<string>,
  requested: number,
  draw: (pool: Q[]) => S,
): { selection: S; reused: number; avoided: number } {
  const fresh = avoid.size ? scope.filter((row) => !avoid.has(row.id)) : scope;
  let selection = draw(fresh);

  if (requested > selection.delivered && fresh.length < scope.length) {
    const topped = draw(scope);
    if (topped.delivered > selection.delivered) selection = topped;
  }

  return {
    selection,
    reused: selection.questions.filter((q) => avoid.has(q.id)).length,
    avoided: scope.length - fresh.length,
  };
}

/**
 * The number of questions a request is allowed to ask for. Anything above the
 * ceiling is refused before a single row is read.
 */
export function requestedCount(request: Pick<SelectRequest, "count" | "mcq" | "numerical">): number {
  const typed = request.mcq !== undefined || request.numerical !== undefined;
  return typed ? Math.max(0, (request.mcq ?? 0) + (request.numerical ?? 0)) : Math.max(0, request.count ?? 0);
}

export async function selectForPaper(request: SelectRequest): Promise<PaperSelectResult> {
  const requested = requestedCount(request);
  if (!request.unlimited && requested > MAX_QUESTIONS) {
    throw new RangeError(`A paper can hold at most ${MAX_QUESTIONS} questions.`);
  }

  const { rows, excluded } = await loadScope(client(), request.keys);
  const scopeYears = filterPoolByYears(rows, request.years);
  const subjects =
    (request.keys.length
      ? SUBJECTS.filter((subject) => rows.some((row) => row.subject === subject))
      : []) as Subject[];

  const draw = (pool: PoolQuestion[]): GeneratedSelection =>
    generatePaper({
      pool,
      subjects: subjects.length ? subjects : [...SUBJECTS],
      count: requested,
      mcq: request.mcq,
      numerical: request.numerical,
      mode: request.mode ?? "practice",
      chapterAccuracy: request.chapterAccuracy,
      years: request.years ?? undefined,
      seed: request.seed,
      cap: request.unlimited ? Number.POSITIVE_INFINITY : MAX_PAPER_QUESTIONS,
    });

  const { selection, reused, avoided } = drawPreferringFresh(
    scopeYears,
    new Set(request.avoid ?? []),
    requested,
    draw,
  );

  return {
    target: "paper",
    ids: selection.questions.map((q) => q.id),
    requested,
    delivered: selection.delivered,
    perSubject: selection.perSubject,
    shortfall: selection.shortfall,
    excluded,
    reused,
    avoided,
    cappedAt: MAX_QUESTIONS,
  };
}

export async function selectForMock(request: SelectRequest): Promise<MockSelectResult> {
  const { rows, excluded } = await loadScope(client(), request.keys);
  // A mock keeps its NTA shape (20 MCQ + 5 integer per subject); the owner's
  // no-limit setting is about papers, not about breaking the pattern.
  const selection = buildMockSelection(rows, [...SUBJECTS], {
    allowPartial: Boolean(request.allowPartial),
    years: request.years ?? undefined,
    seed: request.seed,
  });

  return {
    target: "mock",
    ids: selection.questions.map((q) => q.id),
    isPartial: selection.isPartial,
    canLaunchFull: selection.canLaunchFull,
    availability: selection.availability,
    excluded,
    cappedAt: MAX_QUESTIONS,
  };
}

/**
 * The setup screen's counts — per subject availability and the years present in
 * the chosen chapters — derived from the pre-aggregated `chapter_year_counts`
 * table, never from the questions themselves.
 */
export { mockAvailabilityFromCounts };

/**
 * Real papers.
 *
 * The catalogue and the mock both come from one read of every 2025–2026 row's
 * date, shift and slot. The bank is small enough (a few thousand rows) that a
 * warm instance can hold the dates for five minutes; the statements themselves
 * are dropped the moment they have been checked.
 */
const REAL_PAPER_CACHE_MS = 5 * 60_000;
let realPaperCache: { at: number; rows: PaperRow[] } | null = null;

interface RealPaperSourceRow {
  id: string;
  year: number;
  session: string | null;
  exam_date: string | null;
  shift: string | null;
  subject: string | null;
  type: string | null;
  statement_latex: string | null;
}

export async function loadRealPaperRows(useCache = true): Promise<PaperRow[]> {
  if (useCache && realPaperCache && Date.now() - realPaperCache.at < REAL_PAPER_CACHE_MS) {
    return realPaperCache.rows;
  }

  const supabase = client();
  const rows: PaperRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("questions")
      .select("id,year,session,exam_date,shift,subject,type,statement_latex")
      .in("year", [...REAL_PAPER_YEARS])
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as RealPaperSourceRow[];
    for (const row of page) {
      // Same gate as the chapter draw: a paper never contains a question whose
      // statement does not render, and the counts shown to the student use the
      // same filter, so "22 of 75" means 22 usable questions.
      if (!row.id || !row.subject || !row.type) continue;
      if (assessStatement(row.statement_latex).length > 0) continue;
      rows.push({
        id: row.id,
        year: Number(row.year),
        session: String(row.session ?? ""),
        exam_date: row.exam_date,
        shift: row.shift,
        subject: row.subject,
        type: row.type,
      });
    }
    if (page.length < PAGE) break;
  }

  realPaperCache = { at: Date.now(), rows };
  return rows;
}

/** Which 2025–2026 papers exist, and how much of each the bank holds. */
export async function realPaperCatalogue(useCache = true): Promise<PaperCatalogue> {
  return summarisePapers(await loadRealPaperRows(useCache));
}

/**
 * The ids of one real paper — that paper's alone.
 *
 * Nothing from another date is ever added: a 45/75 paper is a 45-question mock,
 * and the full 75 is only possible once the bank holds all of it.
 */
export async function selectPaperMock(key: string): Promise<PaperMock> {
  return buildPaperMock(await loadRealPaperRows(), key);
}
