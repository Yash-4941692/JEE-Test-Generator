import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/server";
import { assessStatement } from "@/lib/question-quality";
import type { Subject } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * The pool a paper is drawn from — minus every question whose text did not
 * survive its PDF.
 *
 * Selection used to happen in the browser against `questions` directly, which
 * meant the generator could only see chapter, year and difficulty; a statement
 * full of OCR dust looked like any other row and was handed to a student. The
 * readability check needs the full text, so the pool is assembled here, where
 * the dictionary lives.
 *
 * Nothing secret is exposed: `questions` is already public SELECT.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const keys = (url.searchParams.get("keys") ?? "")
    .split(/[\n,]/)
    .map((key) => key.trim())
    .filter(Boolean);
  return respond(keys);
}

export async function POST(request: Request) {
  let keys: string[] = [];
  try {
    const body = (await request.json()) as { keys?: unknown };
    if (Array.isArray(body.keys)) keys = body.keys.filter((k): k is string => typeof k === "string").slice(0, 400);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  return respond(keys);
}

async function respond(rawKeys: string[]): Promise<NextResponse> {
  const keys = rawKeys;
  const bySubject = new Map<string, Set<string>>();
  for (const key of keys) {
    const [subject, ...rest] = key.split("::");
    const chapter = rest.join("::");
    if (!subject || !chapter) continue;
    if (!bySubject.has(subject)) bySubject.set(subject, new Set());
    bySubject.get(subject)!.add(chapter);
  }
  if (!bySubject.size) return NextResponse.json({ pool: [], excluded: 0, total: 0 });

  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client
      .from("questions")
      .select("id,subject,chapter,type,difficulty,year,session,concept_cluster,statement_latex")
      .in("subject", [...bySubject.keys()])
      .in("chapter", [...new Set([...bySubject.values()].flatMap((set) => [...set]))])
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < pageSize) break;
  }

  const pool = rows
    .filter((row) => bySubject.get(String(row.subject))?.has(String(row.chapter)))
    .filter((row) => assessStatement(String(row.statement_latex ?? "")).length === 0)
    .map((row) => ({
      id: String(row.id),
      subject: row.subject as Subject,
      chapter: String(row.chapter),
      type: row.type as "MCQ" | "NUMERICAL",
      difficulty: row.difficulty as "Easy" | "Moderate" | "Hard",
      year: Number(row.year),
      session: row.session,
      concept_cluster: String(row.concept_cluster ?? ""),
    }));

  return NextResponse.json(
    {
      pool,
      total: rows.length,
      excluded: rows.length - pool.length,
    },
    { headers: { "Cache-Control": "no-store, max-age=0, must-revalidate" } },
  );
}
