import { NextResponse } from "next/server";
import { AiBusyError, AiDeadlineError } from "@/lib/ai";
import { isAdminRequest } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { rewriteSolutionFormatting, type SourceQuestion } from "@/lib/solution-writer";
import type { WrittenSolution } from "../route";
import type { QuestionType } from "@/lib/types";
import { isBonusAnswer } from "@/lib/scoring";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * "The physics is right, the typesetting is wrong — ask it again."
 *
 * The owner reads the written bank looking for exactly this, so the fix has to be
 * one click from the row he is reading, with room to say what he wants ("show
 * every algebra step") and no risk of losing the content he approved: the rewrite
 * is only accepted when every digit survives it, and an answer that no longer
 * agrees with the printed key is stored as unverified rather than as confirmed.
 *
 * Admin-only; the rewritten text is written back to `questions`, so this is an
 * edit to the bank, not a private preview.
 */

type Body = { id?: string; note?: string };

export async function POST(request: Request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: "Administrators only." }, { status: 403 });
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }

  const id = (body.id ?? "").trim();
  if (!id) return NextResponse.json({ error: "Which question?" }, { status: 400 });
  const note = (body.note ?? "").slice(0, 400);

  const client = createAdminClient();
  const { data: row, error: readError } = await client
    .from("questions")
    .select(
      "id,type,subject,chapter,year,statement_latex,options_json,correct_answer,solution_latex,solution_status,diagram_urls",
    )
    .eq("id", id)
    .maybeSingle();

  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  if (!row) return NextResponse.json({ error: `No question ${id}.` }, { status: 404 });
  if ((row.solution_status ?? "") === "official") {
    // The official solution is the paper's own text. Reformatting it would put a
    // model's paraphrase where NTA's answer used to be.
    return NextResponse.json({ error: "The official solution is never rewritten." }, { status: 409 });
  }
  if (!String(row.solution_latex ?? "").trim()) {
    return NextResponse.json(
      { error: "Nothing stored to reformat — write a solution for this question first." },
      { status: 400 },
    );
  }

  const question: SourceQuestion = {
    id: String(row.id),
    type: (row.type ?? "MCQ") as QuestionType,
    subject: String(row.subject ?? ""),
    chapter: String(row.chapter ?? ""),
    statement_latex: String(row.statement_latex ?? ""),
    options_json: (row.options_json ?? null) as Record<string, string> | null,
    correct_answer: String(row.correct_answer ?? ""),
    solution_latex: String(row.solution_latex ?? ""),
    solution_status: (row.solution_status as string | null) ?? null,
    diagram_urls: Array.isArray(row.diagram_urls) ? (row.diagram_urls as string[]) : null,
  };

  let rewrite;
  try {
    rewrite = await rewriteSolutionFormatting(question, note, { deadlineAt: Date.now() + 85_000 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = error instanceof AiBusyError || error instanceof AiDeadlineError ? 503 : 502;
    return NextResponse.json({ error: message }, { status });
  }
  if (!rewrite) {
    return NextResponse.json(
      { error: "No provider returned a complete, valid solution rewrite. Try again in a minute." },
      { status: 502 },
    );
  }

  // Only preserve student-confirmed status when the row was ALREADY confirmed,
  // every digit survived, and the answer still matches the printed key. Never
  // auto-promote an unverified row to `ai_confirmed` without student votes.
  const letter = (value: string) => value.replace(/[^A-Da-d]/g, "").toUpperCase().slice(0, 1);
  const agrees =
    !rewrite.digitsChanged &&
    (isBonusAnswer(question.correct_answer) ||
      (question.type === "MCQ"
        ? letter(rewrite.finalAnswer) === letter(question.correct_answer)
        : rewrite.finalAnswer.trim() === question.correct_answer.trim()));
  const wasConfirmed = (row.solution_status ?? "") === "ai_confirmed";
  const status = wasConfirmed && agrees ? "ai_confirmed" : "ai_unverified";

  const writtenAt = new Date().toISOString();
  const { error: writeError } = await client
    .from("questions")
    .update({
      solution_latex: rewrite.latex,
      solution_status: status,
      solution_provider: rewrite.provider,
      solution_model: rewrite.model,
      solution_written_at: writtenAt,
    })
    .eq("id", id);
  if (writeError) return NextResponse.json({ error: writeError.message }, { status: 500 });

  const updated: WrittenSolution = {
    id,
    subject: question.subject,
    chapter: question.chapter,
    year: Number(row.year ?? 0) || 0,
    type: question.type,
    question: question.statement_latex,
    options: (question.options_json ?? {}) as Record<string, string>,
    correct_answer: question.correct_answer,
    solution: rewrite.latex,
    status,
    provider: rewrite.provider,
    model: rewrite.model,
    written_at: writtenAt,
  };

  return NextResponse.json(
    {
      row: updated,
      digitsChanged: rewrite.digitsChanged,
      note: rewrite.digitsChanged
        ? "The rewrite changed a digit, so it is stored as unverified — read it before trusting it."
        : !agrees
          ? "Rewritten, but the answer no longer matches the key — stored as unverified."
          : wasConfirmed
            ? "Rewritten cleanly and kept as confirmed."
            : "Rewritten cleanly and stored as unverified (awaiting student confirmation).",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
