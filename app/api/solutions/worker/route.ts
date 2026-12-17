import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { AiBusyError, AiConfigError, getAiHealthSummary } from "@/lib/ai";
import { authenticateRequest } from "@/lib/supabase/server";
import { buildSolution, type SourceQuestion } from "@/lib/solution-writer";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The background half of the solution writer.
 *
 * One call claims a small batch of questions that have no worked solution,
 * writes them, and records the outcome. It is deliberately short-lived: a
 * serverless function cannot hold a job open for hours, so the *queue* is the
 * long-lived thing and whoever is allowed to trigger it keeps calling.
 *
 * Who triggers it: the admin's browser (silently, while the site is open) and
 * the admin panel's "work now" button. Students never see it.
 *
 * Authorization is the admin's session, or the server-held solution token. The
 * token path exists so a cron or a script can drive it without a user.
 */
export const runtime = "nodejs";
export const maxDuration = 120;

const QUESTION_COLUMNS =
  "id,type,subject,chapter,statement_latex,options_json,correct_answer,solution_latex,solution_status,diagram_urls";

/** Two writers at a time: fast enough, and gentle with the model's per-minute quota. */
const CONCURRENCY = 2;

type Action = "run" | "stats" | "retry_failed" | "pause" | "resume";

export async function POST(request: Request) {
  const token = process.env.SOLUTION_TOKEN_SECRET;

  const provided = (request.headers.get("x-worker-token") ?? "").trim();
  let allowed = Boolean(token && provided && provided === token);
  if (!allowed) {
    const auth = await authenticateRequest(request);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    if (!auth.isAdmin) {
      return NextResponse.json({ error: "Only the admin can run the solution pipeline." }, { status: 403 });
    }
    allowed = true;
  }
  if (!allowed) return NextResponse.json({ error: "Not allowed." }, { status: 403 });

  let body: { action?: Action; batch?: number } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    /* an empty body means "run" */
  }

  const action: Action = body.action ?? "run";
  const batch = Math.min(Math.max(Number(body.batch) || 6, 1), 12);

  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const statsOf = async () => {
    const { data, error } = await client.rpc("solution_worker_stats", { p_token: token });
    if (error) throw new Error(error.message);
    return data as Record<string, unknown> | null;
  };

  try {
    if (action === "stats") {
      const [{ data: recent }, stats, health] = await Promise.all([
        client.rpc("recent_solution_jobs", { p_token: token, p_limit: 20 }),
        statsOf(),
        getAiHealthSummary().catch(() => null),
      ]);
      return NextResponse.json({ stats, recent: recent ?? [], ...(health ? { restart: health.restart } : {}) });
    }

    if (action === "pause" || action === "resume") {
      await client.rpc("set_solution_worker", { p_token: token, p_on: action === "resume" });
      const [stats, health] = await Promise.all([statsOf(), getAiHealthSummary().catch(() => null)]);
      return NextResponse.json({ stats, ...(health ? { restart: health.restart } : {}) });
    }

    if (action === "retry_failed") {
      const { data, error } = await client.rpc("retry_failed_solution_jobs", { p_token: token });
      if (error) throw new Error(error.message);
      const [stats, health] = await Promise.all([statsOf(), getAiHealthSummary().catch(() => null)]);
      return NextResponse.json({
        retried: Number(data ?? 0),
        stats,
        ...(health ? { restart: health.restart } : {}),
      });
    }

    // --- run -----------------------------------------------------------------
    // New questions (an import, a manual entry) join the queue here, so nothing
    // has to remember to enqueue them.
    await client.rpc("enqueue_missing_solutions", { p_token: token, p_limit: 500 });

    const runBatch = async (
      includeDiagrams: boolean,
      limit: number,
    ): Promise<{ processed: { id: string; status: string; note?: string }[]; claimedCount: number }> => {
      const { data: claimed, error: claimError } = await client.rpc("claim_solution_jobs", {
        p_token: token,
        p_limit: limit,
        p_include_diagrams: includeDiagrams,
      });
      if (claimError) throw new Error(claimError.message);

      const ids = ((claimed ?? []) as { question_id: string }[]).map((row) => row.question_id);
      if (!ids.length) return { processed: [], claimedCount: 0 };

      const { data: rows, error: readError } = await createAdminClient().from("questions").select(QUESTION_COLUMNS).in("id", ids);
      if (readError) throw new Error(readError.message);

      const byId = new Map(((rows ?? []) as SourceQuestion[]).map((row) => [row.id, row]));
      const processed: { id: string; status: string; note?: string }[] = [];

      for (let index = 0; index < ids.length; index += CONCURRENCY) {
        const slice = ids.slice(index, index + CONCURRENCY);
        let quotaAbortError: Error | null = null;
        const results = await Promise.all(
          slice.map(async (id) => {
            const question = byId.get(id);
            if (!question) {
              await client.rpc("finish_solution_job", {
                p_token: token,
                p_id: id,
                p_ok: false,
                p_note: "The question is no longer in the bank.",
              });
              return { id, status: "missing" };
            }
            try {
              const result = await buildSolution(client, question, token);
              return { id, status: result.status, note: result.note || undefined };
            } catch (error) {
              if (error instanceof AiBusyError || error instanceof AiConfigError) {
                quotaAbortError = error;
                return { id, status: "deferred" };
              }
              const note = error instanceof Error ? error.message : "The solution writer failed.";
              await client.rpc("finish_solution_job", { p_token: token, p_id: id, p_ok: false, p_note: note });
              return { id, status: "unavailable", note };
            }
          }),
        );
        if (quotaAbortError) {
          const releaseIds = [
            ...results.filter((r) => r.status === "deferred").map((r) => r.id),
            ...ids.slice(index + CONCURRENCY),
          ];
          if (releaseIds.length) {
            await client.rpc("release_solution_jobs", { p_token: token, p_ids: releaseIds });
          }
          throw quotaAbortError;
        }
        processed.push(...results);
      }

      return { processed, claimedCount: ids.length };
    };

    const initialHealth = await getAiHealthSummary().catch(() => null);
    const preferTextOnly = Boolean(initialHealth && !initialHealth.restart.visionReadyNow && initialHealth.restart.readyNow);
    let usedDiagrams = !preferTextOnly;

    let outcome: { processed: { id: string; status: string; note?: string }[]; claimedCount: number };
    try {
      outcome = await runBatch(usedDiagrams, batch);
    } catch (error) {
      if ((error instanceof AiBusyError || error instanceof AiConfigError) && usedDiagrams) {
        const afterHealth = await getAiHealthSummary().catch(() => null);
        if (afterHealth?.restart.readyNow) {
          usedDiagrams = false;
          outcome = await runBatch(false, batch);
        } else {
          throw error;
        }
      } else {
        throw error;
      }
    }

    const [stats, health] = await Promise.all([statsOf(), getAiHealthSummary().catch(() => null)]);
    if (outcome.claimedCount === 0 && !usedDiagrams && Number(stats?.pending ?? 0) > 0) {
      throw new AiBusyError(
        "Every vision-capable AI provider is busy or rate-limited for the remaining diagram questions right now.",
      );
    }

    return NextResponse.json({ processed: outcome.processed, stats, ...(health ? { restart: health.restart } : {}) });
  } catch (error) {
    const health = await getAiHealthSummary().catch(() => null);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "The solution pipeline could not run.",
        retryable: true,
        ...(health ? { restart: health.restart } : {}),
      },
      { status: 503 },
    );
  }
}
