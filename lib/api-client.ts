"use client";

import { supabaseBrowser } from "./supabase/client";
import { canonicalChapter, chapterError } from "./syllabus";
import { makeQuestionId } from "./question-id";
import { SUBJECTS, type Session, type Subject } from "./types";
import { normalizeQuestionType, readQuestionDifficulty } from "./question-type";
import type { PublishError, PublishResult } from "./admin-types";
import { planBatches } from "./publish-batches";
import type { SolutionStatus } from "./types";
import type { RestartSummary } from "./ai/restart";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Retries once after a short pause when the server reports a transient failure
 * (Gemini "high demand" 503 / gateway 502). The server already retries internally;
 * this covers longer spikes without making the admin click again.
 */
async function fetchWithRetry(url: string, init: RequestInit, retries = 1): Promise<Response> {
  let response = await fetch(url, init);
  for (let attempt = 0; attempt < retries; attempt++) {
    if (response.status !== 502 && response.status !== 503) return response;
    await sleep(2500 * (attempt + 1));
    response = await fetch(url, init);
  }
  return response;
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabaseBrowser().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Your session expired. Please sign in again.");
  return { Authorization: `Bearer ${token}` };
}

/**
 * A bulk import is sent in batches — see `lib/publish-batches.ts` for why and
 * how. One import still looks like one import to the admin: the batch answers
 * are added back up here.
 */
function emptyResult(): PublishResult {
  return {
    ok: true,
    inserted: 0,
    updated: 0,
    total: 0,
    difficultyMix: { Easy: 0, Moderate: 0, Hard: 0 },
    unrecognisedDifficulties: [],
  };
}

export interface PublishProgress {
  done: number;
  total: number;
  /** Checking reads the file and writes nothing; publishing is the write. */
  phase: "checking" | "publishing";
}

interface BatchOutcome {
  result: PublishResult;
  errors: PublishError[];
  /** The server route could not be reached; the browser did the work. */
  offline: boolean;
}

/**
 * One batch — validated, or written, depending on `dryRun`.
 *
 * If the server route is unreachable (it answers 503 when it cannot reach
 * Supabase, or the fetch itself fails), the browser does the same job against
 * the database directly; RLS still allows only admins to write. The offline
 * path validates through the same rules, so a dry run there is still a dry run.
 */
async function postBatch(
  questions: Array<Record<string, unknown>>,
  dryRun: boolean,
  offset: number,
): Promise<BatchOutcome> {
  const headers = await authHeader();

  const viaBrowser = async (): Promise<BatchOutcome> => ({
    ...(await clientPublish(questions, { dryRun, offset })),
    offline: true,
  });

  let res: Response;
  try {
    res = await fetch("/api/admin/publish", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ questions, dryRun }),
    });
  } catch (e) {
    if (e instanceof TypeError) return viaBrowser();
    throw e;
  }

  if (res.status === 503) return viaBrowser();

  if (res.status === 413) {
    throw new Error(
      "The server refused this batch as too large (413). That should not happen — report it with the file size.",
    );
  }

  const json = await res.json().catch(() => ({}));

  // Validation problems are the point of a dry run: report them, do not throw.
  if (res.status === 422) {
    const batchErrors: PublishError[] = Array.isArray(json.errors) ? json.errors : [];
    const positioned = batchErrors.map((item) => ({ ...item, index: item.index + offset }));
    if (dryRun) return { result: emptyResult(), errors: positioned, offline: false };
    const error = new Error(`${positioned.length} question(s) failed validation.`);
    (error as Error & { errors?: PublishError[] }).errors = positioned;
    throw error;
  }

  if (!res.ok) {
    const positioned = (Array.isArray(json.errors) ? json.errors : []).map(
      (item: PublishError) => ({ ...item, index: item.index + offset }),
    );
    const error = new Error(typeof json.error === "string" ? json.error : `Publish failed (${res.status})`);
    (error as Error & { errors?: PublishError[] }).errors = positioned;
    throw error;
  }

  return { result: json as PublishResult, errors: [], offline: false };
}

/**
 * Publishes an import in two passes.
 *
 * **Check.** Every batch is validated and nothing is written — so a file with
 * three bad rows out of three hundred is reported as three problems and the
 * bank is untouched, instead of the first forty rows landing and the import
 * dying on row 41.
 *
 * **Publish.** Only once the whole file has passed are the batches written, in
 * order, and their answers added back up into one result.
 *
 * The split is invisible in the numbers the admin sees: one import, one summary.
 */
export async function publishQuestions(
  questions: Array<Record<string, unknown>>,
  options: { onProgress?: (progress: PublishProgress) => void } = {},
): Promise<{ result: PublishResult; errors: PublishError[]; viaFallback?: boolean }> {
  const batches = planBatches(questions);
  const total = questions.length;

  // ---- pass 1: check ------------------------------------------------------
  const problems: PublishError[] = [];
  let done = 0;
  options.onProgress?.({ done: 0, total, phase: "checking" });

  for (const batch of batches) {
    const outcome = await postBatch(batch.rows, true, batch.offset);
    problems.push(...outcome.errors);
    done += batch.rows.length;
    options.onProgress?.({ done, total, phase: "checking" });
  }

  if (problems.length) {
    const error = new Error(
      `${problems.length} problem${problems.length === 1 ? "" : "s"} found — nothing was imported.`,
    ) as Error & { errors?: PublishError[] };
    error.errors = problems;
    throw error;
  }

  // ---- pass 2: write ------------------------------------------------------
  const combined = emptyResult();
  const errors: PublishError[] = [];
  const unrecognised = new Set<string>();
  let viaFallback = false;
  done = 0;
  options.onProgress?.({ done: 0, total, phase: "publishing" });

  for (const batch of batches) {
    let outcome: BatchOutcome;
    try {
      outcome = await postBatch(batch.rows, false, batch.offset);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Publish failed.";
      const already = done > 0 ? ` ${done} of ${total} questions were published before this batch failed;` : "";
      const error = new Error(`${message}${already} re-run the import to finish the rest.`) as Error & {
        errors?: PublishError[];
        partial?: number;
      };
      error.errors = [...errors, ...(((e as Error & { errors?: PublishError[] }).errors) ?? [])];
      error.partial = done;
      throw error;
    }

    viaFallback = viaFallback || outcome.offline;
    combined.inserted += outcome.result.inserted;
    combined.updated += outcome.result.updated;
    combined.total += outcome.result.total;
    const mix = outcome.result.difficultyMix;
    if (mix && combined.difficultyMix) {
      combined.difficultyMix.Easy += mix.Easy;
      combined.difficultyMix.Moderate += mix.Moderate;
      combined.difficultyMix.Hard += mix.Hard;
    }
    for (const value of outcome.result.unrecognisedDifficulties ?? []) unrecognised.add(value);
    errors.push(...outcome.errors);

    done += batch.rows.length;
    options.onProgress?.({ done, total, phase: "publishing" });
  }

  combined.unrecognisedDifficulties = [...unrecognised].slice(0, 8);
  return { result: combined, errors, viaFallback };
}

const SOLUTION_STATUS_SET: SolutionStatus[] = ["none", "official", "ai_verified", "ai_unverified", "ai_mismatch"];

function normalizeSolutionStatus(value: unknown, solution: string): SolutionStatus {
  return SOLUTION_STATUS_SET.includes(value as SolutionStatus)
    ? (value as SolutionStatus)
    : solution.trim()
      ? "official"
      : "none";
}

/**
 * The same import, done from the browser, for when the server route cannot be
 * reached. RLS still allows only admins to write, so this is not a loosening.
 *
 * It collects problems rather than throwing on the first one, so the check pass
 * behaves the same whether the server or the browser did it.
 */
async function clientPublish(
  questions: Array<Record<string, unknown>>,
  options: { dryRun?: boolean; offset?: number } = {},
): Promise<{ result: PublishResult; errors: PublishError[] }> {
  const offset = options.offset ?? 0;
  const difficultyMix = { Easy: 0, Moderate: 0, Hard: 0 };
  const unrecognised = new Set<string>();
  const problems: PublishError[] = [];
  const rows: Array<Record<string, unknown>> = [];

  questions.forEach((q, index) => {
    const subject = String(q.subject ?? "");
    if (!SUBJECTS.includes(subject as Subject)) {
      problems.push({ index: offset + index, message: `Invalid subject "${subject}"` });
      return;
    }
    const chapter = canonicalChapter(subject as Subject, String(q.chapter ?? ""));
    if (!chapter) {
      problems.push({ index: offset + index, message: chapterError(subject as Subject, String(q.chapter ?? "")) });
      return;
    }
    const statement = String(q.statement_latex ?? "").trim();
    if (statement.length < 5) {
      problems.push({ index: offset + index, message: "statement is empty" });
      return;
    }
    const answer = String(q.correct_answer ?? "").trim();
    if (!answer) {
      problems.push({ index: offset + index, message: "official answer is required" });
      return;
    }
    const year = Number(q.year);
    if (!Number.isFinite(year)) {
      problems.push({ index: offset + index, message: "invalid year" });
      return;
    }

    const rawOptions = (q.options_json ?? {}) as Record<string, string>;
    const type = normalizeQuestionType(q.type, rawOptions);
    const optionsJson = type === "MCQ" ? rawOptions : {};
    const session: Session = q.session === "Session 2" ? "Session 2" : "Session 1";
    const reading = readQuestionDifficulty(q);
    difficultyMix[reading.value] += 1;
    if (!reading.recognised) unrecognised.add(reading.raw || "(missing)");
    const diagramUrls = Array.isArray(q.diagram_urls) ? (q.diagram_urls as string[]) : [];
    const diagramStatus =
      diagramUrls.length > 0
        ? "attached"
        : q.diagram_status === "missing_original"
          ? "missing_original"
          : "none";

    rows.push({
      id: String(q.id || "").trim() || makeQuestionId(subject as Subject, year, session, statement),
      year,
      session,
      exam_date: String(q.exam_date ?? ""),
      shift: String(q.shift ?? ""),
      subject,
      chapter,
      concept: String(q.concept ?? ""),
      concept_cluster: String(q.concept_cluster ?? ""),
      type,
      difficulty: reading.value,
      statement_latex: statement,
      options_json: optionsJson,
      correct_answer: answer,
      solution_latex: String(q.solution_latex ?? ""),
      solution_status: normalizeSolutionStatus(q.solution_status, String(q.solution_latex ?? "")),
      diagram_urls: diagramUrls,
      diagram_status: diagramStatus,
      source_ref: String(q.source_ref ?? ""),
    });
  });

  if (problems.length) return { result: emptyResult(), errors: problems };

  const sb = supabaseBrowser();
  const ids = rows.map((r) => r.id as string);
  const { data: existing, error: existingError } = await sb.from("questions").select("id").in("id", ids);
  if (existingError) throw new Error(existingError.message);
  const existingIds = new Set((existing ?? []).map((r) => r.id as string));

  const result: PublishResult = {
    ok: true,
    inserted: ids.filter((id) => !existingIds.has(id)).length,
    updated: ids.filter((id) => existingIds.has(id)).length,
    total: rows.length,
    difficultyMix,
    unrecognisedDifficulties: [...unrecognised].slice(0, 8),
  };

  if (options.dryRun) return { result, errors: [] };

  const { error } = await sb.from("questions").upsert(rows, { onConflict: "id", ignoreDuplicates: false });
  if (error) throw new Error(error.message);

  return { result, errors: [] };
}

export interface AiProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  supportsVision?: boolean;
  cooling: boolean;
  cooldownSeconds: number;
  coolingUntil?: number | null;
  model: string | null;
  lastOkAt: number | null;
  lastError: string | null;
  updatedAt?: number | null;
  /** Consecutive provider-level failures. */
  strikes: number;
  /** True once it has failed ten in a row and been moved behind the others. */
  demoted: boolean;
  restartAt?: number | null;
  restartReason?: string | null;
  needsAction?: boolean;
}

/** The vendor's own answer to a one-line test call. */
export interface AiProbe {
  id: string;
  label: string;
  model: string;
  ok: boolean;
  error?: string;
}

export interface AiStatus {
  providers: AiProviderStatus[];
  order: string[];
  restart?: RestartSummary;
  available: Array<{ id: string; configured: boolean }>;
  /** Providers that have a key but are skipped on purpose, and why. */
  sidelined: Record<string, string>;
  configured: number;
  probes?: AiProbe[];
}

/**
 * Which models are wired up and which one is currently resting.
 *
 * `probe` asks each provider a one-line question and returns what it said, so a
 * key that merely *exists* can be told apart from one that works. It costs one
 * small request per provider, so it only runs when the admin asks for it.
 */
export async function fetchAiStatus(probe = false): Promise<AiStatus> {
  const headers = await authHeader();
  const res = await fetch(`/api/admin/ai-status${probe ? "?probe=1" : ""}`, { headers, cache: "no-store" });
  const json = (await res.json().catch(() => ({}))) as Partial<AiStatus> & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Could not read AI status (${res.status})`);
  return {
    providers: json.providers ?? [],
    order: json.order ?? [],
    restart: json.restart,
    available: json.available ?? [],
    sidelined: json.sidelined ?? {},
    configured: json.configured ?? 0,
    ...(json.probes ? { probes: json.probes } : {}),
  };
}

export async function uploadDiagram(blob: Blob, path: string): Promise<string> {
  const sb = supabaseBrowser();
  const { error } = await sb.storage.from("question-diagrams").upload(path, blob, {
    contentType: "image/webp",
    upsert: true,
    cacheControl: "31536000",
  });
  if (error) throw new Error(`Diagram upload failed: ${error.message}`);
  const { data } = sb.storage.from("question-diagrams").getPublicUrl(path);
  return data.publicUrl;
}

export type AiSolutionItem = {
  id: string;
  /** cached = already stored for this question (official, or confirmed by a student). */
  status: "cached" | "ai_verified" | "unavailable";
  solution_latex: string;
  note?: string;
  /** Stored text is the official solution — there is nothing to vote on. */
  official?: boolean;
  /** Proof that freshly written text came from our server, shown next to the vote buttons. */
  signature?: string;
  /** Stored and confirmed by a student (status ai_confirmed). */
  confirmed?: boolean;
  /** What this student said about the stored solution last time. */
  your_verdict?: "correct" | "wrong";
};

export type SolutionVoteOutcome =
  | "saved"
  | "kept"
  | "deleted"
  | "not_saved"
  | "unsaveable"
  | "conflict"
  | "no_solution"
  | "already_voted"
  | "missing";

/** Result of the admin health probe — see app/api/admin/solution-health/route.ts. */
export type SolutionStorageHealth = {
  storage: "verified" | "token_mismatch" | "no_secret" | "no_sample" | "unknown";
  counts: { official: number; confirmed: number; unconfirmed: number };
  checked_id: string | null;
};

/**
 * Checks that written solutions are actually being kept: the server replays a
 * stored solution through `store_solution_draft`, which only answers `exists`
 * when the token it was given matches the one in the database.
 */
/** One written solution as the admin bank viewer shows it. */
export interface WrittenSolution {
  id: string;
  subject: string;
  chapter: string;
  year: number;
  type: string;
  question: string;
  /** A–D for an MCQ, empty for a numerical. */
  options: Record<string, string>;
  correct_answer: string;
  solution: string;
  status: string;
  provider: string | null;
  model: string | null;
  written_at: string | null;
}

/** The owner asking for a stored solution to be re-set, not re-solved. */
export interface RewriteResult {
  row: WrittenSolution;
  digitsChanged: boolean;
  note: string;
}

export interface WrittenSolutionsPage {
  rows: WrittenSolution[];
  total: number;
  byModel: Array<{ model: string; provider: string | null; count: number }>;
}

/**
 * The written solutions themselves, newest first, with the model that wrote
 * each one. Students read one solution at a time behind an answered question;
 * this is the owner reading the bank to see how the providers actually write.
 */
export async function fetchWrittenSolutions(args: {
  q?: string;
  model?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<WrittenSolutionsPage> {
  const params = new URLSearchParams();
  if (args.q?.trim()) params.set("q", args.q.trim());
  if (args.model) params.set("model", args.model);
  params.set("limit", String(args.limit ?? 20));
  params.set("offset", String(args.offset ?? 0));
  const headers = await authHeader();
  const res = await fetch(`/api/admin/solutions?${params.toString()}`, { headers, cache: "no-store" });
  const json = (await res.json().catch(() => ({}))) as Partial<WrittenSolutionsPage> & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Could not read the written solutions (${res.status})`);
  return { rows: json.rows ?? [], total: json.total ?? 0, byModel: json.byModel ?? [] };
}

/**
 * Asks a provider to re-set a stored solution in place.
 *
 * Same content, better typesetting — and the server only marks it confirmed when
 * every digit survived and the answer still matches the printed key.
 */
export async function rewriteWrittenSolution(id: string, note = ""): Promise<RewriteResult> {
  const headers = await authHeader();
  const res = await fetch("/api/admin/solutions/rewrite", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ id, note }),
  });
  const json = (await res.json().catch(() => ({}))) as Partial<RewriteResult> & { error?: string };
  if (!res.ok || !json.row) throw new Error(json.error ?? `Could not rewrite this solution (${res.status})`);
  return { row: json.row, digitsChanged: Boolean(json.digitsChanged), note: json.note ?? "" };
}

export async function fetchSolutionHealth(): Promise<SolutionStorageHealth> {
  const headers = await authHeader();
  const res = await fetchWithRetry("/api/admin/solution-health", { headers });
  const json = (await res.json().catch(() => ({}))) as Partial<SolutionStorageHealth> & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Could not check solution storage (${res.status})`);
  return {
    storage: json.storage ?? "unknown",
    counts: json.counts ?? { official: 0, confirmed: 0, unconfirmed: 0 },
    checked_id: json.checked_id ?? null,
  };
}

export type SolutionVoteResult = {
  outcome: SolutionVoteOutcome;
  correct: number;
  wrong: number;
};

/**
 * Record a student's verdict on a worked solution.
 *
 * A fresh solution is only stored when the student says it is correct; a stored
 * one is kept until "not correct" votes outnumber "correct" ones.
 */
export async function voteSolution(input: {
  id: string;
  verdict: "correct" | "wrong";
  solution?: string;
  signature?: string;
}): Promise<SolutionVoteResult> {
  const headers = await authHeader();
  const res = await fetch("/api/solutions/vote", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(input),
  });

  const json = (await res.json().catch(() => ({}))) as Partial<SolutionVoteResult> & { error?: string };
  if (!res.ok) {
    throw new Error(typeof json.error === "string" ? json.error : "Your vote could not be saved.");
  }
  return {
    outcome: (json.outcome ?? "unsaveable") as SolutionVoteOutcome,
    correct: Number(json.correct ?? 0),
    wrong: Number(json.wrong ?? 0),
  };
}

/**
 * Ask the server for the worked solution of one question (see /api/solutions).
 * The server writes it and proves it against the printed answer key. The text is
 * not stored: it becomes the question's solution only after a student reads it
 * and marks it correct (see voteSolution).
 */
export async function requestSolutions(
  ids: string[],
): Promise<{ items: AiSolutionItem[]; error?: string; retryable?: boolean }> {
  const headers = await authHeader();
  const res = await fetchWithRetry("/api/solutions", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ ids }),
  });

  const json = (await res.json().catch(() => ({}))) as {
    items?: AiSolutionItem[];
    error?: string;
    retryable?: boolean;
  };
  const items = Array.isArray(json.items) ? json.items : [];

  if (!res.ok) {
    return {
      items,
      error: typeof json.error === "string" ? json.error : "The solution service could not be reached.",
      retryable: json.retryable ?? (res.status === 502 || res.status === 503),
    };
  }
  return { items };
}

// ---------------------------------------------------------------------------
// The background solution pipeline (admin only)
// ---------------------------------------------------------------------------

export type SolutionWorkerStats = {
  questions: number;
  solved: number;
  official: number;
  pending: number;
  running: number;
  done: number;
  failed: number;
  done_24h: number;
  failed_24h: number;
  paused: boolean;
};

export type SolutionJobRow = {
  question_id: string;
  status: "done" | "failed";
  attempts: number;
  note: string | null;
  finished_at: string | null;
  subject: string | null;
  chapter: string | null;
};

export class PipelineBusyError extends Error {
  restart?: RestartSummary;
  onlyDiagramsLeft?: boolean;
  visionLimited?: boolean;
  constructor(message: string, restart?: RestartSummary, onlyDiagramsLeft?: boolean, visionLimited?: boolean) {
    super(message);
    this.name = "PipelineBusyError";
    this.restart = restart;
    this.onlyDiagramsLeft = onlyDiagramsLeft;
    this.visionLimited = visionLimited;
  }
}

export type SolutionWorkerResult = {
  stats: SolutionWorkerStats | null;
  recent?: SolutionJobRow[];
  processed?: { id: string; status: string; note?: string }[];
  retried?: number;
  partial?: boolean;
  restart?: RestartSummary;
  onlyDiagramsLeft?: boolean;
  visionLimited?: boolean;
  error?: string;
};

/**
 * One tick of the background pipeline.
 *
 * A tick writes at most `batch` solutions, so a browser can drive the whole
 * backlog without ever holding a request open long enough to time out.
 */
export async function runSolutionWorker(input: {
  action?: "run" | "stats" | "retry_failed" | "pause" | "resume";
  batch?: number;
  textOnly?: boolean;
}): Promise<SolutionWorkerResult> {
  const headers = await authHeader();
  const res = await fetch("/api/solutions/worker", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const json = (await res.json().catch(() => ({}))) as Partial<SolutionWorkerResult> & { error?: string };
  if (!res.ok) {
    const message = json.error ?? `The solution pipeline could not run (${res.status}).`;
    if (res.status === 503 || res.status === 429 || Boolean(json.restart)) {
      throw new PipelineBusyError(message, json.restart, json.onlyDiagramsLeft, json.visionLimited);
    }
    throw new Error(message);
  }
  return {
    stats: (json.stats ?? null) as SolutionWorkerStats | null,
    recent: json.recent,
    processed: json.processed,
    retried: json.retried,
    partial: json.partial,
    restart: json.restart,
    onlyDiagramsLeft: json.onlyDiagramsLeft,
    visionLimited: json.visionLimited,
  };
}

export async function fetchSolutionPipeline(): Promise<{
  stats: SolutionWorkerStats | null;
  recent: SolutionJobRow[];
  restart?: RestartSummary;
}> {
  const result = await runSolutionWorker({ action: "stats" });
  return { stats: result.stats, recent: result.recent ?? [], restart: result.restart };
}

export interface GeminiCondenseCounts {
  remaining: number;
  geminiRemaining: number;
  diagramRemaining: number;
}

export interface GeminiCondenseResult extends GeminiCondenseCounts {
  processed: number;
  condensed: number;
}

export async function fetchGeminiCondenseCount(): Promise<GeminiCondenseCounts> {
  const headers = await authHeader();
  const res = await fetch("/api/admin/solutions/condense", { headers, cache: "no-store" });
  const json = (await res.json().catch(() => ({}))) as Partial<GeminiCondenseCounts> & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Could not check pending solutions (${res.status}).`);
  return {
    remaining: Number(json.remaining ?? 0),
    geminiRemaining: Number(json.geminiRemaining ?? 0),
    diagramRemaining: Number(json.diagramRemaining ?? 0),
  };
}

export async function runGeminiCondense(batch = 4): Promise<GeminiCondenseResult> {
  const headers = await authHeader();
  const res = await fetch("/api/admin/solutions/condense", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ batch }),
  });
  const json = (await res.json().catch(() => ({}))) as Partial<GeminiCondenseResult> & {
    error?: string;
    restart?: RestartSummary;
  };
  if (!res.ok) {
    throw new PipelineBusyError(json.error ?? `Could not clean up solutions (${res.status}).`, json.restart);
  }
  return {
    processed: Number(json.processed ?? 0),
    condensed: Number(json.condensed ?? 0),
    remaining: Number(json.remaining ?? 0),
    geminiRemaining: Number(json.geminiRemaining ?? 0),
    diagramRemaining: Number(json.diagramRemaining ?? 0),
  };
}
