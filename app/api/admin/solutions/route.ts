import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * The owner reading the written bank.
 *
 * Everything students can see here is one question at a time, and only after
 * they have answered it — which is right for a student and useless for the person
 * who wants to know how the four providers actually write. So this returns the
 * solutions themselves, newest first, with the provider and model that produced
 * each one, and the question they belong to as context.
 *
 * Admin-only and server-side: `questions` has no grant to `anon`, and this route
 * is the one place that hands a solution back without a paper around it.
 */

export type WrittenSolution = {
  id: string;
  subject: string;
  chapter: string;
  year: number;
  type: string;
  /** The statement, as stored (`statement_latex` in the table). */
  question: string;
  /** A–D for an MCQ, empty for a numerical. */
  options: Record<string, string>;
  correct_answer: string;
  solution: string;
  status: string;
  provider: string | null;
  model: string | null;
  written_at: string | null;
};

export type WrittenSolutionsPage = {
  rows: WrittenSolution[];
  total: number;
  /** How many solutions each model has written — the shape of the bank at a glance. */
  byModel: Array<{ model: string; provider: string | null; count: number }>;
};

export async function GET(request: Request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: "Administrators only." }, { status: 403 });
  }

  const url = new URL(request.url);
  const search = (url.searchParams.get("q") ?? "").trim();
  const model = (url.searchParams.get("model") ?? "").trim();
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 60);
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);

  const client = createAdminClient();

  let query = client
    .from("questions")
    .select(
      "id,subject,chapter,year,type,statement_latex,options_json,correct_answer,solution_latex,solution_status,solution_provider,solution_model,solution_written_at",
      { count: "exact" },
    )
    .not("solution_latex", "is", null)
    .neq("solution_latex", "")
    .order("solution_written_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: true })
    .range(offset, offset + limit - 1);

  // A single column filter keeps "show me everything Groq wrote" a click rather
  // than a manual scan through thousands of rows.
  if (model) query = query.eq("solution_model", model);

  if (search) {
    const safe = search.replace(/[%,()]/g, " ").trim();
    if (safe) query = query.or(`id.ilike.%${safe}%,chapter.ilike.%${safe}%,concept.ilike.%${safe}%`);
  }

  const { data, error, count } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows: WrittenSolution[] = (data ?? []).map((row) => ({
    id: String(row.id),
    subject: String(row.subject ?? ""),
    chapter: String(row.chapter ?? ""),
    year: Number(row.year ?? 0),
    type: String(row.type ?? ""),
    question: String(row.statement_latex ?? ""),
    options: (row.options_json ?? {}) as Record<string, string>,
    correct_answer: String(row.correct_answer ?? ""),
    solution: String(row.solution_latex ?? ""),
    status: String(row.solution_status ?? "none"),
    provider: row.solution_provider ? String(row.solution_provider) : null,
    model: row.solution_model ? String(row.solution_model) : null,
    written_at: row.solution_written_at ? String(row.solution_written_at) : null,
  }));

  // Twelve models at most, so a group-by in the database is cheaper and more
  // honest than counting what this page happens to hold.
  const { data: grouped } = await client.rpc("solution_model_counts");
  const byModel = ((grouped ?? []) as Array<{ model: string | null; provider: string | null; n: number }>).map(
    (row) => ({
      model: row.model ?? "(before this was recorded)",
      provider: row.provider,
      count: Number(row.n ?? 0),
    }),
  );

  const page: WrittenSolutionsPage = { rows, total: count ?? rows.length, byModel };
  return NextResponse.json(page, { headers: { "cache-control": "no-store" } });
}
