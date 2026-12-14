import { NextResponse } from "next/server";
import { realPaperCatalogue, selectPaperMock } from "@/lib/pool-select";
import { signQuestionIds } from "@/lib/question-signature";
import { allowRequest, limitKey } from "@/lib/rate-limit";
import { currentUserId, isAdminRequest } from "@/lib/api-auth";
import { MIN_MOCK_QUESTIONS, PaperTooSmallError, REAL_PAPER_YEARS, fullestPaper, papersBySize } from "@/lib/exam-paper";

/**
 * Real papers: which 2025–2026 shifts exist, and the questions of one.
 *
 * Two requests, one resource:
 *
 *  - `GET` answers "what can you give me?" — every date and shift the bank can
 *    name, with how many of its 75 questions are held, ranked by that count so
 *    the fullest dates come first.
 *  - `POST { key }` answers "give me that paper" — its ids, signed like any
 *    other paper so `/api/questions/by-ids` will hand them back.
 *
 * The paper's questions and no others: a shift holding 45 of its 75 is a
 * 45-question mock, not 45 plus 30 from the nearest date. The full 75 is only
 * possible once the bank holds all 75, which is what `complete` says.
 */
export const runtime = "nodejs";
export const maxDuration = 60;

function readKey(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 160) : "";
}

export async function GET(request: Request) {
  const owner = await isAdminRequest(request);
  const userId = await currentUserId(request);
  const who = limitKey(request, userId);
  if (!owner && !allowRequest(`real-papers:${who}`, 30, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Try again in a little while." }, { status: 429 });
  }

  try {
    const catalogue = await realPaperCatalogue();
    return NextResponse.json(
      {
        years: [...REAL_PAPER_YEARS],
        minQuestions: MIN_MOCK_QUESTIONS,
        papers: papersBySize(catalogue.papers),
        undated: catalogue.undated,
        fullest: fullestPaper(catalogue.papers),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not read the paper list." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const owner = await isAdminRequest(request);
  const userId = await currentUserId(request);
  const who = limitKey(request, userId);
  if (!owner && !allowRequest(`real-paper:${who}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Try again in a little while." }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Expected JSON body." }, { status: 400 });
  }

  const key = readKey(body.key);
  if (!key) {
    return NextResponse.json({ error: "Pick a paper first." }, { status: 400 });
  }

  try {
    const result = await selectPaperMock(key);
    // Same signature every other paper gets: it is what lets `by-ids` give the
    // questions back, and what the paper's stored state records.
    const sig = signQuestionIds(result.ids);
    return NextResponse.json({ ...result, sig }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof PaperTooSmallError) {
      return NextResponse.json({ error: error.message, code: "not_enough" }, { status: 400 });
    }
    if (error instanceof RangeError) {
      return NextResponse.json({ error: error.message, code: "unknown_paper" }, { status: 404 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not build that paper." },
      { status: 500 },
    );
  }
}
