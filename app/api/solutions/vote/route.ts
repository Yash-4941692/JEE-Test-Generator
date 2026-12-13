import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/supabase/server";
import { latexProblem } from "@/lib/solution-latex";
import { solutionSignatureValid } from "@/lib/solution-signature";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 30;

type Verdict = "correct" | "wrong";

export type VoteOutcome =
  | "saved" // a freshly written solution was stored because this student confirmed it
  | "kept" // a stored solution stayed, this vote is counted
  | "deleted" // this vote tipped the tally, so the solution was dropped
  | "not_saved" // marked wrong on a solution that was never stored — nothing to keep
  | "unsaveable" // we could not prove the text came from us, so nothing was stored
  | "conflict" // another solution is stored for this question
  | "no_solution" // the stored solution has already been removed
  | "already_voted" // this student has already had their say on this solution
  | "missing"; // the question no longer exists

/**
 * A student's verdict on a worked solution.
 *
 * `/api/solutions` already stored the text it wrote (status `ai_unverified`), so
 * this route is normally just a tally: one vote per student, forever. A "correct"
 * verdict promotes the draft to `ai_confirmed`; more "not correct" than "correct"
 * votes removes the solution together with every vote, so the next generated
 * solution starts from zero. The signed-draft branch below stays as the fallback
 * for the one case where the server could not store what it wrote.
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: { id?: string; verdict?: string; solution?: string; signature?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Expected JSON body." }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  const verdict: Verdict | null = body.verdict === "correct" ? "correct" : body.verdict === "wrong" ? "wrong" : null;
  if (!id || !verdict) return NextResponse.json({ error: "A question and a verdict are required." }, { status: 400 });

  const answer = (outcome: VoteOutcome, extra: Record<string, unknown> = {}) =>
    NextResponse.json({ outcome, id, verdict, correct: 0, wrong: 0, ...extra });

  const { data: row, error: readError } = await createAdminClient()
    .from("questions")
    .select("id,solution_latex")
    .eq("id", id)
    .maybeSingle();
  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  if (!row) return answer("missing");

  const stored = String(row.solution_latex ?? "").trim();

  // A solution the student just read, not stored yet: only a "correct" click does
  // anything, and only for text we can prove we wrote.
  if (!stored) {
    if (verdict === "wrong") return answer("not_saved");

    const secret = process.env.SOLUTION_TOKEN_SECRET;
    const draft = typeof body.solution === "string" ? body.solution : "";
    const signature = typeof body.signature === "string" ? body.signature : "";

    if (!secret || !draft || latexProblem(draft) || !solutionSignatureValid(id, draft, signature, secret)) {
      return answer("unsaveable");
    }

    const { data, error } = await auth.client.rpc("confirm_solution", {
      p_id: id,
      p_solution: draft,
      p_token: secret,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const result = String(data ?? "");
    if (result === "saved") return answer("saved", { correct: 1, wrong: 0 });
    if (result === "exists") return answer("kept", { correct: 1, wrong: 0 });
    if (result === "conflict") return answer("conflict");
    return answer("unsaveable");
  }

  // A stored solution: every reader votes, and the tally decides whether it lives.
  const { data, error } = await auth.client.rpc("vote_solution", { p_id: id, p_verdict: verdict });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const tally = (data ?? {}) as { status?: string; correct?: number; wrong?: number };
  const outcome: VoteOutcome =
    tally.status === "deleted"
      ? "deleted"
      : tally.status === "no_solution"
        ? "no_solution"
        : tally.status === "missing"
          ? "missing"
          : tally.status === "already_voted"
            ? "already_voted"
            : "kept";

  return answer(outcome, { correct: Number(tally.correct ?? 0), wrong: Number(tally.wrong ?? 0) });
}
