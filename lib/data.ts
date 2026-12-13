"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseBrowser } from "./supabase/client";
import type { ChapterCount, ConceptCluster, MockSetupSubjectAvailability, PaperMode, Question, Subject } from "./types";
import { chapterKey } from "./types";
import type { YearCount } from "./years";

const QUESTION_COLUMNS =
  "id,year,session,exam_date,shift,subject,chapter,concept,concept_cluster,type,difficulty,statement_latex,options_json,correct_answer,solution_latex,solution_status,diagram_urls,diagram_status,source_ref,created_at";

const PAGE_SIZE = 1000;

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
  requested: number;
  delivered: number;
  shortfall: number;
  perSubject: Record<string, number>;
  excluded: number;
  cappedAt: number;
}

export interface MockSelectionResult {
  ids: string[];
  isPartial: boolean;
  canLaunchFull: boolean;
  availability: MockSetupSubjectAvailability[];
  excluded: number;
}

async function postSelect(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch("/api/questions/select", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
}): Promise<PaperSelection> {
  const payload = await postSelect({ ...input, target: "paper" });
  return {
    ids: (payload.ids as string[]) ?? [],
    requested: Number(payload.requested ?? 0),
    delivered: Number(payload.delivered ?? 0),
    shortfall: Number(payload.shortfall ?? 0),
    perSubject: (payload.perSubject as Record<string, number>) ?? {},
    excluded: Number(payload.excluded ?? 0),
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

export async function fetchQuestionsByIds(ids: string[]): Promise<Question[]> {
  if (!ids.length) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 80) chunks.push(ids.slice(i, i + 80));

  const results = await Promise.all(
    chunks.map((chunk) =>
      client()
        .from("questions")
        .select(QUESTION_COLUMNS)
        .in("id", chunk)
        .then(({ data, error }) => {
          if (error) throw new Error(error.message);
          return (data ?? []).map((row) => mapQuestionRow(row as Record<string, unknown>));
        }),
    ),
  );

  const byId = new Map(results.flat().map((q) => [q.id, q]));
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
export async function fetchCoverageMeta(): Promise<CoverageRow[]> {
  const rows = await pageAll<Record<string, unknown>>((from, to) =>
    client().from("questions").select("year,session,subject,chapter").range(from, to),
  );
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
