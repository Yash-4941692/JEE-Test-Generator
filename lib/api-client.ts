"use client";

import { supabaseBrowser } from "./supabase/client";
import { canonicalChapter, chapterError } from "./syllabus";
import { makeQuestionId } from "./question-id";
import { SUBJECTS, type Session, type Subject } from "./types";
import { normalizeQuestionType, readQuestionDifficulty } from "./question-type";
import type { PublishError, PublishResult } from "./admin-types";
import { planBatches } from "./publish-batches";
import type { SolutionStatus } from "./types";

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

/**
 * Publishes through the validated server route, in batches. If the route is
 * unavailable (e.g. the server cannot reach Supabase), falls back to a direct
 * browser upsert — still protected by RLS, which only allows admin writes.
 */
export async function publishQuestions(
  questions: Array<Record<string, unknown>>,
  options: { onProgress?: (done: number, total: number) => void } = {},
): Promise<{ result: PublishResult; errors: PublishError[]; viaFallback?: boolean }> {
  const batches = planBatches(questions);
  const total = questions.length;
  const combined = emptyResult();
  const errors: PublishError[] = [];
  const unrecognised = new Set<string>();
  let viaFallback = false;
  let done = 0;

  options.onProgress?.(0, total);

  for (const batch of batches) {
    let outcome: { result: PublishResult; errors: PublishError[]; viaFallback?: boolean };
    try {
      outcome = await publishBatch(batch.rows);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Publish failed.";
      const already = done > 0 ? ` ${done} of ${total} questions were published before this batch failed;` : "";
      const error = new Error(`${message}${already} re-run the import to finish the rest.`) as Error & {
        errors?: PublishError[];
        partial?: number;
      };
      error.errors = [
        ...errors,
        ...(((e as Error & { errors?: PublishError[] }).errors) ?? []).map((item) => ({
          ...item,
          index: item.index + batch.offset,
        })),
      ];
      error.partial = done;
      throw error;
    }

    viaFallback = viaFallback || Boolean(outcome.viaFallback);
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
    errors.push(...outcome.errors.map((item) => ({ ...item, index: item.index + batch.offset })));

    done += batch.rows.length;
    options.onProgress?.(done, total);
  }

  combined.unrecognisedDifficulties = [...unrecognised].slice(0, 8);
  return { result: combined, errors, viaFallback };
}

/** One batch, through the server route with a direct-upsert fallback. */
async function publishBatch(
  questions: Array<Record<string, unknown>>,
): Promise<{ result: PublishResult; errors: PublishError[]; viaFallback?: boolean }> {
  const headers = await authHeader();

  try {
    const res = await fetch("/api/admin/publish", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ questions }),
    });

    if (res.status === 503) {
      return { ...(await clientPublish(questions)), viaFallback: true };
    }

    if (res.status === 413) {
      throw new Error(
        "The server refused this batch as too large (413). That should not happen — report it with the file size.",
      );
    }

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const batchErrors: PublishError[] = Array.isArray(json.errors) ? json.errors : [];
      const error = new Error(typeof json.error === "string" ? json.error : `Publish failed (${res.status})`);
      (error as Error & { errors?: PublishError[] }).errors = batchErrors;
      throw error;
    }
    return { result: json as PublishResult, errors: [] };
  } catch (e) {
    if (e instanceof TypeError) {
      return { ...(await clientPublish(questions)), viaFallback: true };
    }
    throw e;
  }
}

const SOLUTION_STATUS_SET: SolutionStatus[] = ["none", "official", "ai_verified", "ai_unverified", "ai_mismatch"];

function normalizeSolutionStatus(value: unknown, solution: string): SolutionStatus {
  return SOLUTION_STATUS_SET.includes(value as SolutionStatus)
    ? (value as SolutionStatus)
    : solution.trim()
      ? "official"
      : "none";
}

async function clientPublish(
  questions: Array<Record<string, unknown>>,
): Promise<{ result: PublishResult; errors: PublishError[] }> {
  const difficultyMix = { Easy: 0, Moderate: 0, Hard: 0 };
  const unrecognised = new Set<string>();

  const rows = questions.map((q, index) => {
    const subject = String(q.subject ?? "");
    if (!SUBJECTS.includes(subject as Subject)) {
      throw new Error(`#${index + 1}: invalid subject "${subject}"`);
    }
    const chapter = canonicalChapter(subject as Subject, String(q.chapter ?? ""));
    if (!chapter) {
      throw new Error(`#${index + 1}: ${chapterError(subject as Subject, String(q.chapter ?? ""))}`);
    }
    const statement = String(q.statement_latex ?? "").trim();
    if (statement.length < 5) throw new Error(`#${index + 1}: statement is empty`);
    const answer = String(q.correct_answer ?? "").trim();
    if (!answer) throw new Error(`#${index + 1}: official answer is required`);
    const year = Number(q.year);
    if (!Number.isFinite(year)) throw new Error(`#${index + 1}: invalid year`);

    const rawOptions = (q.options_json ?? {}) as Record<string, string>;
    const type = normalizeQuestionType(q.type, rawOptions);
    const options = type === "MCQ" ? rawOptions : {};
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

    return {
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
      options_json: options,
      correct_answer: answer,
      solution_latex: String(q.solution_latex ?? ""),
      solution_status: normalizeSolutionStatus(q.solution_status, String(q.solution_latex ?? "")),
      diagram_urls: diagramUrls,
      diagram_status: diagramStatus,
      source_ref: String(q.source_ref ?? ""),
    };
  });

  const sb = supabaseBrowser();
  const ids = rows.map((r) => r.id);
  const { data: existing, error: existingError } = await sb.from("questions").select("id").in("id", ids);
  if (existingError) throw new Error(existingError.message);
  const existingIds = new Set((existing ?? []).map((r) => r.id as string));

  const { error } = await sb.from("questions").upsert(rows, { onConflict: "id", ignoreDuplicates: false });
  if (error) throw new Error(error.message);

  return {
    result: {
      ok: true,
      inserted: ids.filter((id) => !existingIds.has(id)).length,
      updated: ids.filter((id) => existingIds.has(id)).length,
      total: rows.length,
      difficultyMix,
      unrecognisedDifficulties: [...unrecognised].slice(0, 8),
    },
    errors: [],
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

export type SolutionWorkerResult = {
  stats: SolutionWorkerStats | null;
  recent?: SolutionJobRow[];
  processed?: { id: string; status: string; note?: string }[];
  retried?: number;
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
}): Promise<SolutionWorkerResult> {
  const headers = await authHeader();
  const res = await fetch("/api/solutions/worker", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const json = (await res.json().catch(() => ({}))) as Partial<SolutionWorkerResult> & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `The solution pipeline could not run (${res.status}).`);
  return {
    stats: (json.stats ?? null) as SolutionWorkerStats | null,
    recent: json.recent,
    processed: json.processed,
    retried: json.retried,
  };
}

export async function fetchSolutionPipeline(): Promise<{
  stats: SolutionWorkerStats | null;
  recent: SolutionJobRow[];
}> {
  const result = await runSolutionWorker({ action: "stats" });
  return { stats: result.stats, recent: result.recent ?? [] };
}
