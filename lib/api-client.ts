"use client";

import { supabaseBrowser } from "./supabase/client";
import { canonicalChapter } from "./syllabus";
import { makeQuestionId } from "./question-id";
import { SUBJECTS, type Session, type Subject } from "./types";
import { normalizeQuestionType } from "./question-type";
import type { ExtractedQuestion, ExtractionDiagnostics, PublishError, PublishResult, SolutionResult } from "./admin-types";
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

export async function extractPdf(form: FormData): Promise<{
  questions: ExtractedQuestion[];
  warnings: string[];
  model: string;
  count: number;
  diagnostics?: ExtractionDiagnostics;
}> {
  const headers = await authHeader();
  let res: Response;
  try {
    res = await fetchWithRetry("/api/admin/extract-pdf", { method: "POST", headers, body: form });
  } catch {
    throw new Error(
      "The extraction API is unreachable from this environment. Server-side extraction needs outbound access to Supabase and Gemini — deploy the app or run it with network access. Manual entry and bulk JSON import still work.",
    );
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof json.error === "string" ? json.error : `Extraction failed (${res.status})`);
  return json;
}

/**
 * Formatting agent: repairs LaTeX, spacing and OCR artefacts without changing any content.
 * The server refuses any rewrite whose digits differ from the original.
 */
export async function polishQuestions(
  questions: Array<{
    id: string;
    type: "MCQ" | "NUMERICAL";
    statement_latex: string;
    options_json?: Record<string, string>;
    correct_answer?: string;
  }>,
): Promise<{
  items: Array<{ id: string; changed: boolean; statement_latex: string; options_json: Record<string, string>; notes: string }>;
  count: number;
  model: string;
  warnings: string[];
}> {
  const headers = await authHeader();
  const res = await fetchWithRetry("/api/admin/polish", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ questions }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof json.error === "string" ? json.error : `Formatting failed (${res.status})`);
  return json;
}

/**
 * Writes one AI solution per question and cross-checks its final answer with the
 * printed answer key. The server never publishes: it returns a verdict per question.
 */
export async function generateSolutions(
  questions: Array<Record<string, unknown>>,
): Promise<{ results: SolutionResult[]; counts: { verified: number; mismatches: number; unverified: number; total: number } }> {
  const headers = await authHeader();
  let res: Response;
  try {
    res = await fetchWithRetry("/api/admin/solutions", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ questions }),
    });
  } catch {
    throw new Error("The solution service is unreachable from this environment. Deploy the app or retry.");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof json.error === "string" ? json.error : `Solution generation failed (${res.status})`);
  return json;
}

/**
 * Publishes through the validated server route. If that route is unavailable
 * (e.g. the server cannot reach Supabase), falls back to a direct browser
 * upsert — still protected by RLS, which only allows admin writes.
 */
export async function publishQuestions(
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

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errors: PublishError[] = Array.isArray(json.errors) ? json.errors : [];
      const error = new Error(typeof json.error === "string" ? json.error : `Publish failed (${res.status})`);
      (error as Error & { errors?: PublishError[] }).errors = errors;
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
  const rows = questions.map((q, index) => {
    const subject = String(q.subject ?? "");
    if (!SUBJECTS.includes(subject as Subject)) {
      throw new Error(`#${index + 1}: invalid subject "${subject}"`);
    }
    const chapter = canonicalChapter(subject as Subject, String(q.chapter ?? ""));
    if (!chapter) {
      throw new Error(`#${index + 1}: "${q.chapter}" is not an official NTA chapter for ${subject}`);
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
      difficulty: q.difficulty === "Easy" || q.difficulty === "Hard" ? q.difficulty : "Moderate",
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
