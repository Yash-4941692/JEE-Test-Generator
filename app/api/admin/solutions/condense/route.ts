import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  condenseStoredSolution,
  isTaintedSolution,
  needsStoredCondense,
  questionImages,
  type SourceQuestion,
} from "@/lib/solution-writer";
import type { QuestionType } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 120;

const CONCURRENCY = 2;

type Row = {
  id: string;
  type: string | null;
  subject: string | null;
  chapter: string | null;
  statement_latex: string | null;
  options_json: Record<string, string> | null;
  correct_answer: string | null;
  solution_latex: string | null;
  solution_status: string | null;
  diagram_urls: string[] | null;
};

async function allowed(request: Request): Promise<boolean> {
  const token = process.env.SOLUTION_TOKEN_SECRET;
  const provided = (request.headers.get("x-worker-token") ?? "").trim();
  if (token && provided && provided === token) return true;
  return isAdminRequest(request);
}

async function fetchUncondensedGeminiRows() {
  const client = createAdminClient();
  const { data, error } = await client
    .from("questions")
    .select(
      "id,type,subject,chapter,statement_latex,options_json,correct_answer,solution_latex,solution_status,diagram_urls",
    )
    .is("solution_condensed_at", null)
    .neq("solution_status", "official")
    .not("solution_latex", "is", null)
    .or("solution_provider.eq.gemini,solution_model.ilike.%gemini%")
    .limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as Row[];
}

function rowNeedsWork(row: Row): boolean {
  return needsStoredCondense(String(row.solution_latex ?? ""), questionImages(row).length > 0);
}

export async function GET(request: Request) {
  if (!(await allowed(request))) {
    return NextResponse.json({ error: "Administrators only." }, { status: 403 });
  }
  try {
    const rows = await fetchUncondensedGeminiRows();
    const remaining = rows.filter(rowNeedsWork).length;
    return NextResponse.json({ remaining }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not check Gemini solutions." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  if (!(await allowed(request))) {
    return NextResponse.json({ error: "Administrators only." }, { status: 403 });
  }

  let body: { batch?: number } = {};
  try {
    body = (await request.json()) as { batch?: number };
  } catch {
    /* default batch */
  }
  const batch = Math.min(Math.max(Number(body.batch) || 4, 1), 8);

  const client = createAdminClient();
  try {
    const rows = await fetchUncondensedGeminiRows();
    const alreadyShortIds = rows.filter((row) => !rowNeedsWork(row)).map((row) => row.id);

    if (alreadyShortIds.length) {
      await client
        .from("questions")
        .update({ solution_condensed_at: new Date().toISOString() })
        .in("id", alreadyShortIds);
    }

    const verbose = rows
      .filter(rowNeedsWork)
      .sort((a, b) => {
        const aText = String(a.solution_latex ?? "");
        const bText = String(b.solution_latex ?? "");
        const aPriority = isTaintedSolution(aText) || questionImages(a).length > 0 ? 1 : 0;
        const bPriority = isTaintedSolution(bText) || questionImages(b).length > 0 ? 1 : 0;
        if (aPriority !== bPriority) return bPriority - aPriority;
        return bText.length - aText.length;
      });

    const picked = verbose.slice(0, batch);
    if (!picked.length) {
      return NextResponse.json({ processed: 0, condensed: 0, remaining: 0, results: [] });
    }

    const token = process.env.SOLUTION_TOKEN_SECRET;
    const results: Array<{
      id: string;
      outcome: "condensed" | "kept" | "withheld" | "retry";
      oldLen: number;
      newLen: number;
    }> = [];

    for (let index = 0; index < picked.length; index += CONCURRENCY) {
      const slice = picked.slice(index, index + CONCURRENCY);
      const sliceResults = await Promise.all(
        slice.map(async (row) => {
          const oldText = String(row.solution_latex ?? "");
          const question: SourceQuestion = {
            id: String(row.id),
            type: (row.type ?? "MCQ") as QuestionType,
            subject: String(row.subject ?? ""),
            chapter: String(row.chapter ?? ""),
            statement_latex: String(row.statement_latex ?? ""),
            options_json: (row.options_json ?? null) as Record<string, string> | null,
            correct_answer: String(row.correct_answer ?? ""),
            solution_latex: oldText,
            solution_status: (row.solution_status as string | null) ?? null,
            diagram_urls: Array.isArray(row.diagram_urls) ? row.diagram_urls : null,
          };

          try {
            const condensed = await condenseStoredSolution(question);
            if (!condensed) {
              return { id: question.id, outcome: "retry" as const, oldLen: oldText.length, newLen: oldText.length };
            }

            const now = new Date().toISOString();
            if (condensed.outcome === "updated") {
              const { error: updateError } = await client
                .from("questions")
                .update({
                  solution_latex: condensed.latex,
                  solution_provider: condensed.provider,
                  solution_model: condensed.model,
                  solution_written_at: now,
                  solution_condensed_at: now,
                })
                .eq("id", question.id);
              if (updateError) {
                return { id: question.id, outcome: "retry" as const, oldLen: oldText.length, newLen: oldText.length };
              }
              return {
                id: question.id,
                outcome: "condensed" as const,
                oldLen: oldText.length,
                newLen: condensed.latex.length,
              };
            }

            if (condensed.outcome === "withhold") {
              const { error: clearError } = await client
                .from("questions")
                .update({
                  solution_latex: null,
                  solution_status: "none",
                  solution_provider: null,
                  solution_model: null,
                  solution_written_at: null,
                  solution_condensed_at: now,
                })
                .eq("id", question.id);
              if (clearError) {
                return { id: question.id, outcome: "retry" as const, oldLen: oldText.length, newLen: oldText.length };
              }
              if (token) {
                const note = `Withheld tainted Gemini solution that did not honestly derive ${question.correct_answer}.`;
                await client.rpc("finish_solution_job", { p_token: token, p_id: question.id, p_ok: false, p_note: note });
                await client.rpc("finish_solution_job", { p_token: token, p_id: question.id, p_ok: false, p_note: note });
              }
              return { id: question.id, outcome: "withheld" as const, oldLen: oldText.length, newLen: 0 };
            }

            await client.from("questions").update({ solution_condensed_at: now }).eq("id", question.id);
            return { id: question.id, outcome: "kept" as const, oldLen: oldText.length, newLen: oldText.length };
          } catch {
            return { id: question.id, outcome: "retry" as const, oldLen: oldText.length, newLen: oldText.length };
          }
        }),
      );
      results.push(...sliceResults);
    }

    const doneCount = results.filter((item) => item.outcome !== "retry").length;
    const condensedCount = results.filter((item) => item.outcome === "condensed" || item.outcome === "withheld").length;
    const remaining = Math.max(verbose.length - doneCount, 0);

    return NextResponse.json({
      processed: results.length,
      condensed: condensedCount,
      remaining,
      results,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not condense Gemini solutions." },
      { status: 500 },
    );
  }
}
