import { NextResponse } from "next/server";
import { AiBusyError, AiConfigError, AiDeadlineError, getAiHealthSummary } from "@/lib/ai";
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
  solution_provider: string | null;
  solution_model: string | null;
  diagram_urls: string[] | null;
};

const COLUMNS =
  "id,type,subject,chapter,statement_latex,options_json,correct_answer,solution_latex,solution_status,solution_provider,solution_model,diagram_urls";

async function allowed(request: Request): Promise<boolean> {
  const token = process.env.SOLUTION_TOKEN_SECRET;
  const provided = (request.headers.get("x-worker-token") ?? "").trim();
  if (token && provided && provided === token) return true;
  return isAdminRequest(request);
}

async function fetchPendingCleanupRows(): Promise<Row[]> {
  const client = createAdminClient();
  const [geminiRes, diagramRes] = await Promise.all([
    client
      .from("questions")
      .select(COLUMNS)
      .is("solution_condensed_at", null)
      .neq("solution_status", "official")
      .not("solution_latex", "is", null)
      .neq("solution_latex", "")
      .or("solution_provider.eq.gemini,solution_model.ilike.%gemini%")
      .limit(500),
    client
      .from("questions")
      .select(COLUMNS)
      .is("solution_condensed_at", null)
      .neq("solution_status", "official")
      .not("solution_latex", "is", null)
      .neq("solution_latex", "")
      .not("diagram_urls", "is", null)
      .neq("diagram_urls", "[]")
      .limit(500),
  ]);
  if (geminiRes.error) throw new Error(geminiRes.error.message);
  if (diagramRes.error) throw new Error(diagramRes.error.message);

  const byId = new Map<string, Row>();
  for (const row of [...(geminiRes.data ?? []), ...(diagramRes.data ?? [])] as Row[]) {
    if (row.solution_provider === "manual") continue;
    byId.set(row.id, row);
  }
  return [...byId.values()];
}

function isGeminiRow(row: Row): boolean {
  return row.solution_provider === "gemini" || /gemini/i.test(row.solution_model ?? "");
}

function rowNeedsWork(row: Row): boolean {
  return needsStoredCondense(String(row.solution_latex ?? ""), questionImages(row).length > 0);
}

function summarizeRemaining(rows: Row[]) {
  let remaining = 0;
  let geminiRemaining = 0;
  let diagramRemaining = 0;
  for (const row of rows) {
    if (!rowNeedsWork(row)) continue;
    remaining += 1;
    if (questionImages(row).length > 0) diagramRemaining += 1;
    else if (isGeminiRow(row)) geminiRemaining += 1;
  }
  return { remaining, geminiRemaining, diagramRemaining };
}

export async function GET(request: Request) {
  if (!(await allowed(request))) {
    return NextResponse.json({ error: "Administrators only." }, { status: 403 });
  }
  try {
    const rows = await fetchPendingCleanupRows();
    return NextResponse.json(summarizeRemaining(rows), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not check pending solutions." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const deadlineAt = startedAt + 85_000;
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
    const rows = await fetchPendingCleanupRows();
    const alreadyCleanIds = rows.filter((row) => !rowNeedsWork(row)).map((row) => row.id);

    if (alreadyCleanIds.length) {
      await client
        .from("questions")
        .update({ solution_condensed_at: new Date().toISOString() })
        .in("id", alreadyCleanIds);
    }

    const work = rows
      .filter(rowNeedsWork)
      .sort((a, b) => {
        const aText = String(a.solution_latex ?? "");
        const bText = String(b.solution_latex ?? "");
        const aTainted = isTaintedSolution(aText) ? 1 : 0;
        const bTainted = isTaintedSolution(bText) ? 1 : 0;
        if (aTainted !== bTainted) return bTainted - aTainted;
        const aDiag = questionImages(a).length > 0 ? 1 : 0;
        const bDiag = questionImages(b).length > 0 ? 1 : 0;
        if (aDiag !== bDiag) return bDiag - aDiag;
        return bText.length - aText.length;
      });

    const picked = work.slice(0, batch);
    if (!picked.length) {
      return NextResponse.json({
        processed: 0,
        condensed: 0,
        remaining: 0,
        geminiRemaining: 0,
        diagramRemaining: 0,
        results: [],
      });
    }

    const token = process.env.SOLUTION_TOKEN_SECRET;
    const results: Array<{
      id: string;
      outcome: "condensed" | "kept" | "withheld" | "retry";
      oldLen: number;
      newLen: number;
    }> = [];

    for (let index = 0; index < picked.length; index += CONCURRENCY) {
      if (index > 0 && Date.now() - startedAt >= 45_000) break;
      const slice = picked.slice(index, index + CONCURRENCY);
      let quotaAbortError: Error | null = null;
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
            const condensed = await condenseStoredSolution(question, { deadlineAt });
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
                  solution_latex: "",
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
                const note = `Withheld blind/tainted solution that did not honestly derive ${question.correct_answer}.`;
                await client.rpc("finish_solution_job", { p_token: token, p_id: question.id, p_ok: false, p_note: note });
                await client.rpc("finish_solution_job", { p_token: token, p_id: question.id, p_ok: false, p_note: note });
              }
              return { id: question.id, outcome: "withheld" as const, oldLen: oldText.length, newLen: 0 };
            }

            await client.from("questions").update({ solution_condensed_at: now }).eq("id", question.id);
            return { id: question.id, outcome: "kept" as const, oldLen: oldText.length, newLen: oldText.length };
          } catch (error) {
            if (error instanceof AiBusyError || error instanceof AiConfigError || error instanceof AiDeadlineError) {
              quotaAbortError = error;
            }
            return { id: question.id, outcome: "retry" as const, oldLen: oldText.length, newLen: oldText.length };
          }
        }),
      );
      if (quotaAbortError) {
        if ((quotaAbortError as Error) instanceof AiDeadlineError && results.length > 0) {
          results.push(...sliceResults.filter((item) => item.outcome !== "retry"));
          break;
        }
        const health = await getAiHealthSummary().catch(() => null);
        return NextResponse.json(
          {
            error: (quotaAbortError as Error).message,
            retryable: true,
            ...(health ? { restart: health.restart } : {}),
          },
          { status: 503 },
        );
      }
      results.push(...sliceResults);
    }

    const doneIds = new Set(results.filter((item) => item.outcome !== "retry").map((item) => item.id));
    const remainingSummary = summarizeRemaining(work.filter((row) => !doneIds.has(row.id)));
    const condensedCount = results.filter((item) => item.outcome === "condensed" || item.outcome === "withheld").length;

    return NextResponse.json({
      processed: results.length,
      condensed: condensedCount,
      ...remainingSummary,
      results,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not clean up solutions." },
      { status: 500 },
    );
  }
}
