import { NextResponse } from "next/server";
import { AiBusyError, AiDeadlineError } from "@/lib/ai";
import { authenticateRequest } from "@/lib/supabase/server";
import { buildSolution, type GeneratedSolution, type SourceQuestion } from "@/lib/solution-writer";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 120;

const MAX_PER_CALL = 3;

const QUESTION_COLUMNS =
  "id,type,subject,chapter,statement_latex,options_json,correct_answer,solution_latex,solution_status,diagram_urls";

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: { ids?: string[] };
  try {
    body = (await request.json()) as { ids?: string[] };
  } catch {
    return NextResponse.json({ error: "Expected JSON body." }, { status: 400 });
  }

  const ids = Array.from(
    new Set((Array.isArray(body.ids) ? body.ids : []).filter((id) => typeof id === "string" && id.trim())),
  );
  if (!ids.length) return NextResponse.json({ error: "No question ids supplied." }, { status: 400 });
  if (ids.length > MAX_PER_CALL) {
    return NextResponse.json({ error: `Ask for at most ${MAX_PER_CALL} solutions at a time.` }, { status: 400 });
  }

  const { data, error } = await createAdminClient().from("questions").select(QUESTION_COLUMNS).in("id", ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = (data ?? []) as SourceQuestion[];
  if (!rows.length) return NextResponse.json({ error: "Those questions no longer exist." }, { status: 404 });

  const token = process.env.SOLUTION_TOKEN_SECRET;
  const deadlineAt = Date.now() + 85_000;
  const items: GeneratedSolution[] = [];

  try {
    for (const question of rows) {
      items.push(await buildSolution(auth.client, question, token, { deadlineAt }));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "The solution service failed.";
    const status =
      error instanceof AiBusyError || error instanceof AiDeadlineError
        ? 503
        : /api key|permission|unauthor|GEMINI_API_KEY/i.test(message)
          ? 401
          : 502;
    // Partial results are still useful: hand back whatever was written before the failure.
    return NextResponse.json({ items, error: message, retryable: status === 503 }, { status });
  }

  // Stored solutions carry this student's earlier verdict, so the panel can show
  // what they said last time instead of pretending it is a fresh question.
  const storedIds = items.filter((item) => item.status === "cached" && !item.official).map((item) => item.id);
  if (storedIds.length) {
    const { data: votes } = await auth.client
      .from("solution_votes")
      .select("question_id,verdict")
      .in("question_id", storedIds)
      .eq("user_id", auth.userId);
    const byId = new Map((votes ?? []).map((row) => [row.question_id as string, row.verdict as "correct" | "wrong"]));
    if (byId.size) {
      for (const item of items) {
        const verdict = byId.get(item.id);
        if (verdict) item.your_verdict = verdict;
      }
    }
  }

  return NextResponse.json({ items, count: items.length });
}
