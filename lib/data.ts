"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseBrowser } from "./supabase/client";
import type { ChapterCount, ConceptCluster, MockSetupSubjectAvailability, PaperMode, Question, Subject } from "./types";
import { chapterKey } from "./types";
import type { YearCount } from "./years";

const QUESTION_COLUMNS =
  "id,year,session,exam_date,shift,subject,chapter,concept,concept_cluster,type,difficulty,statement_latex,options_json,correct_answer,solution_latex,solution_status,diagram_urls,diagram_status,source_ref,created_at";

const PAGE_SIZE = 1000;
/** One hydration request; big papers are fetched in slices of this. */
const MAX_HYDRATE = 150;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

async function pageAll<T>(
  run: (from: number, to: number) => PromiseLike<PageResult<T>>,
  maxRows = 40000,
): Promise<T[]> {
  const out: T[] = [];
  let from = 0;
  while (from < maxRows) {
    const { data, error } = await run(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    out.push(...data);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return out;
}

function client(): SupabaseClient {
  return supabaseBrowser();
}

export function mapQuestionRow(row: Record<string, unknown>): Question {
  const options = (row.options_json ?? {}) as Question["options_json"];
  const diagrams = row.diagram_urls;
  return {
    id: String(row.id),
    year: Number(row.year),
    session: (row.session as Question["session"]) ?? "Session 1",
    exam_date: String(row.exam_date ?? ""),
    shift: String(row.shift ?? ""),
    subject: row.subject as Subject,
    chapter: String(row.chapter ?? ""),
    concept: String(row.concept ?? ""),
    concept_cluster: String(row.concept_cluster ?? ""),
    type: (row.type as Question["type"]) ?? "MCQ",
    difficulty: (row.difficulty as Question["difficulty"]) ?? "Moderate",
    statement_latex: String(row.statement_latex ?? ""),
    options_json: options,
    correct_answer: String(row.correct_answer ?? ""),
    solution_latex: String(row.solution_latex ?? ""),
    solution_status: (row.solution_status as Question["solution_status"]) ?? "none",
    diagram_urls: Array.isArray(diagrams) ? (diagrams as string[]) : [],
    diagram_status: (row.diagram_status as Question["diagram_status"]) ?? "none",
    source_ref: String(row.source_ref ?? ""),
    created_at: row.created_at ? String(row.created_at) : undefined,
  };
}

export async function fetchChapterCounts(): Promise<ChapterCount[]> {
  const { data, error } = await client()
    .from("chapter_question_counts")
    .select("subject,chapter,total,mcq,numerical,first_year,last_year,years_covered")
    .order("subject", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    subject: row.subject as Subject,
    chapter: String(row.chapter),
    total: Number(row.total ?? 0),
    mcq: Number(row.mcq ?? 0),
    numerical: Number(row.numerical ?? 0),
    first_year: row.first_year === null ? null : Number(row.first_year),
    last_year: row.last_year === null ? null : Number(row.last_year),
    years_covered: Number(row.years_covered ?? 0),
  }));
}

export function countMap(counts: ChapterCount[]): Map<string, ChapterCount> {
  const map = new Map<string, ChapterCount>();
  for (const c of counts) map.set(chapterKey(c.subject, c.chapter), c);
  return map;
}

/**
 * Ask the server for a paper's questions.
 *
 * The browser no longer downloads the pool and picks from it: it describes the
 * scope and gets back the ids of the questions that were chosen — 25, 75, 80,
 * 100, never the bank. The server does the filtering by subject, chapter and
 * year, and the random pick inside those ranges.
 */
export interface PaperSelection {
  ids: string[];
  /** Proves these ids came from us; stored with the paper, sent back to load it. */
  sig: string;
  requested: number;
  delivered: number;
  shortfall: number;
  perSubject: Record<string, number>;
  excluded: number;
  /** How many of these questions appeared in one of the reader's last papers. */
  reused: number;
  /** How many questions were withheld because they were used recently. */
  avoided: number;
  cappedAt: number;
}

export interface MockSelectionResult {
  ids: string[];
  sig: string;
  isPartial: boolean;
  canLaunchFull: boolean;
  availability: MockSetupSubjectAvailability[];
  excluded: number;
}

async function sessionToken(): Promise<string | null> {
  try {
    const { data } = await supabaseBrowser().auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function postSelect(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  // The token is how the server knows this is the owner asking: they are not
  // held to the student ceiling.
  const token = await sessionToken();
  const response = await fetch("/api/questions/select", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Could not choose questions.");
  return payload;
}

export async function selectPaperQuestions(input: {
  keys: string[];
  years?: number[] | null;
  mode: PaperMode;
  mcq: number;
  numerical: number;
  chapterAccuracy?: Record<string, { accuracy: number; attempts: number }>;
  /**
   * Question ids the reader has already seen, for guests — whose papers live in
   * their browser, so the server cannot look them up. Signed-in readers are
   * read from the database instead and do not need to send this.
   */
  seen?: string[];
}): Promise<PaperSelection> {
  const payload = await postSelect({ ...input, target: "paper" });
  return {
    ids: (payload.ids as string[]) ?? [],
    sig: typeof payload.sig === "string" ? payload.sig : "",
    requested: Number(payload.requested ?? 0),
    delivered: Number(payload.delivered ?? 0),
    shortfall: Number(payload.shortfall ?? 0),
    perSubject: (payload.perSubject as Record<string, number>) ?? {},
    excluded: Number(payload.excluded ?? 0),
    reused: Number(payload.reused ?? 0),
    avoided: Number(payload.avoided ?? 0),
    cappedAt: Number(payload.cappedAt ?? 150),
  };
}

export async function selectMockQuestions(input: {
  keys: string[];
  years?: number[] | null;
  allowPartial: boolean;
}): Promise<MockSelectionResult> {
  const payload = await postSelect({ ...input, target: "mock" });
  return {
    ids: (payload.ids as string[]) ?? [],
    sig: typeof payload.sig === "string" ? payload.sig : "",
    isPartial: Boolean(payload.isPartial),
    canLaunchFull: Boolean(payload.canLaunchFull),
    availability: (payload.availability as MockSetupSubjectAvailability[]) ?? [],
    excluded: Number(payload.excluded ?? 0),
  };
}

/**
 * Questions per chapter per exam year — the year picker's data source. One row
 * per (chapter, year), so this stays small even when the bank is large.
 */
export async function fetchYearCounts(): Promise<YearCount[]> {
  const { data, error } = await client()
    .from("chapter_year_counts")
    .select("subject,chapter,year,total,mcq,numerical")
    .order("year", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    subject: row.subject as Subject,
    chapter: String(row.chapter),
    year: Number(row.year),
    total: Number(row.total ?? 0),
    mcq: Number(row.mcq ?? 0),
    numerical: Number(row.numerical ?? 0),
  }));
}

/** Counts available questions per selected chapter, without fetching bodies. */
export async function countPoolByType(selectedKeys: string[]): Promise<Record<Subject, { mcq: number; numerical: number; total: number }>> {
  const empty = {
    Physics: { mcq: 0, numerical: 0, total: 0 },
    Chemistry: { mcq: 0, numerical: 0, total: 0 },
    Mathematics: { mcq: 0, numerical: 0, total: 0 },
  } as Record<Subject, { mcq: number; numerical: number; total: number }>;
  const counts = await fetchChapterCounts();
  const keys = new Set(selectedKeys);
  for (const c of counts) {
    if (!keys.has(chapterKey(c.subject, c.chapter))) continue;
    empty[c.subject] = {
      mcq: empty[c.subject].mcq + c.mcq,
      numerical: empty[c.subject].numerical + c.numerical,
      total: empty[c.subject].total + c.total,
    };
  }
  return empty;
}

/**
 * The questions of a paper the server issued.
 *
 * `sig` is the signature that came with the ids when they were chosen. Without
 * it the server refuses — which is what stops anyone from turning a guessed id
 * into a statement now that the `questions` table is closed to browsers.
 */
export async function fetchQuestionsByIds(ids: string[], sig?: string | null): Promise<Question[]> {
  if (!ids.length) return [];

  // Signed in admins may reload papers that predate signatures; the route
  // checks the token itself.
  const token = await sessionToken();

  async function load(chunk: string[], chunkSig?: string | null): Promise<Record<string, unknown>[]> {
    const response = await fetch("/api/questions/by-ids", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ ids: chunk, sig: chunkSig ?? undefined }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      questions?: Record<string, unknown>[];
      error?: string;
      code?: string;
    };
    if (!response.ok) {
      const error = new Error(payload.error ?? "Could not load this paper's questions.");
      (error as Error & { code?: string }).code = payload.code;
      throw error;
    }
    return payload.questions ?? [];
  }

  const rows =
    ids.length <= MAX_HYDRATE
      ? await load(ids, sig)
      : // Only an owner's paper is this long. Chunks keep every response well
        // inside the platform limit; a signature covers the whole set, so a
        // chunked load is authorised by the token instead.
        (
          await Promise.all(
            Array.from({ length: Math.ceil(ids.length / MAX_HYDRATE) }, (_, i) =>
              load(ids.slice(i * MAX_HYDRATE, (i + 1) * MAX_HYDRATE)),
            ),
          )
        ).flat();

  const byId = new Map(rows.map((row) => {
    const q = mapQuestionRow(row);
    return [q.id, q] as const;
  }));
  return ids.map((id) => byId.get(id)).filter((q): q is Question => Boolean(q));
}

export async function fetchConceptClusters(): Promise<ConceptCluster[]> {
  const { data, error } = await client()
    .from("concept_cluster_counts")
    .select("*")
    .order("occurrences", { ascending: false })
    .limit(2000);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    subject: row.subject as Subject,
    chapter: String(row.chapter),
    concept_cluster: String(row.concept_cluster),
    occurrences: Number(row.occurrences ?? 0),
    years_seen: Number(row.years_seen ?? 0),
    first_year: row.first_year === null ? null : Number(row.first_year),
    last_year: row.last_year === null ? null : Number(row.last_year),
    years: Array.isArray(row.years) ? (row.years as number[]) : [],
  }));
}

export interface CoverageRow {
  year: number;
  session: string;
  subject: Subject;
  chapter: string;
}

/** Light-weight metadata for the coverage matrix. */
/**
 * Year/session/subject/chapter for every question, from the server: the table
 * itself is no longer readable from a browser.
 */
export async function fetchCoverageMeta(): Promise<CoverageRow[]> {
  const response = await fetch("/api/questions/coverage-map");
  if (!response.ok) throw new Error("Could not load the coverage matrix.");
  const payload = (await response.json().catch(() => ({}))) as { rows?: Record<string, unknown>[] };
  const rows = payload.rows ?? [];
  return rows.map((r) => ({
    year: Number(r.year),
    session: String(r.session),
    subject: r.subject as Subject,
    chapter: String(r.chapter),
  }));
}

export interface AdminSearchOptions {
  search?: string;
  subject?: Subject | "all";
  chapter?: string;
  type?: string;
  page?: number;
  pageSize?: number;
}

export async function adminSearchQuestions(opts: AdminSearchOptions): Promise<{ rows: Question[]; total: number }> {
  const page = opts.page ?? 0;
  const pageSize = opts.pageSize ?? 20;
  let query = client()
    .from("questions")
    .select(QUESTION_COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .range(page * pageSize, page * pageSize + pageSize - 1);

  if (opts.subject && opts.subject !== "all") query = query.eq("subject", opts.subject);
  if (opts.chapter) query = query.eq("chapter", opts.chapter);
  if (opts.type && opts.type !== "all") query = query.eq("type", opts.type);
  if (opts.search?.trim()) {
    const term = opts.search.trim().replace(/[%,]/g, " ");
    query = query.or(`id.ilike.%${term}%,chapter.ilike.%${term}%,concept.ilike.%${term}%,statement_latex.ilike.%${term}%`);
  }

  const { data, error, count } = await query;
  if (error) throw new Error(error.message);
  return {
    rows: (data ?? []).map((row) => mapQuestionRow(row as Record<string, unknown>)),
    total: count ?? 0,
  };
}

/** One real 2025–2026 paper, as the bank sees it. */
export interface RealPaperSummary {
  key: string;
  year: number;
  session: string;
  /** ISO date, e.g. 2025-04-08. */
  date: string;
  shift: "Morning" | "Evening";
  /** "8 Apr 2025 · Evening" */
  label: string;
  /** Per subject, how much of it the bank holds. */
  counts: Record<Subject, { mcq: number; numerical: number; total: number }>;
  /** How many of the 75 questions are held. */
  total: number;
  missing: number;
  /** True only when all 75 are held — the full replica is possible. */
  complete: boolean;
  /** True when the date holds at least `minQuestions`, so it can be sat. */
  available: boolean;
}

export interface RealPaperCatalogue {
  years: number[];
  /** The smallest paper that can be sat (25 questions). */
  minQuestions: number;
  /** Ranked by how many questions the bank holds, fullest first. */
  papers: RealPaperSummary[];
  /** 2025–26 questions whose date or shift could not be read; never used. */
  undated: number;
  fullest: RealPaperSummary | null;
}

export interface RealPaperSelection {
  ids: string[];
  sig: string;
  total: number;
  /** True only when the mock is all 75 questions of the paper. */
  complete: boolean;
  /** 2 min 24 s a question, as NTA runs it. */
  durationSec: number;
  note: string;
  label: string;
}

/** Which real papers exist — dates, shifts, and what is held of each, fullest first. */
export async function fetchRealPapers(): Promise<RealPaperCatalogue> {
  const token = await sessionToken();
  const response = await fetch("/api/exam-papers", {
    cache: "no-store",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  const payload = (await response.json().catch(() => ({}))) as RealPaperCatalogue & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Could not read the paper list.");
  return {
    years: payload.years ?? [],
    minQuestions: Number(payload.minQuestions ?? 25),
    papers: payload.papers ?? [],
    undated: Number(payload.undated ?? 0),
    fullest: payload.fullest ?? null,
  };
}

/** The questions of one real paper — that paper's alone, never mixed with another date. */
export async function selectRealPaper(key: string): Promise<RealPaperSelection> {
  const token = await sessionToken();
  const response = await fetch("/api/exam-papers", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ key }),
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Could not build that paper.");
  const target = (payload.target ?? {}) as { label?: string };
  return {
    ids: (payload.ids as string[]) ?? [],
    sig: typeof payload.sig === "string" ? payload.sig : "",
    total: Number(payload.total ?? 0),
    complete: Boolean(payload.complete),
    durationSec: Number(payload.durationSec ?? 0),
    note: typeof payload.note === "string" ? payload.note : "",
    label: String(target.label ?? ""),
  };
}
