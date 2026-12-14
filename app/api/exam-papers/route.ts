import { NextResponse } from "next/server";
import { realPaperCatalogue, selectForExactPaper } from "@/lib/pool-select";
import { signQuestionIds } from "@/lib/question-signature";
import { allowRequest, limitKey } from "@/lib/rate-limit";
import { currentUserId, isAdminRequest } from "@/lib/api-auth";
import { REAL_PAPER_YEARS } from "@/lib/exam-paper";

/**
 * Real papers: which 2025–2026 shifts exist, and the 75 questions of one.
 *
 * Two requests, one resource:
 *
 *  - `GET` answers "what can you give me?" — every date and shift the bank can
 *    name, with how many of its 75 questions are actually held.
 *  - `POST { key }` answers "give me that paper" — 75 ids, signed like any other
 *    paper so `/api/questions/by-ids` will hand them back.
 *
 * A paper the bank holds completely comes back whole and marked `exact`. A paper
 * it holds partly still comes back at 75, filled from the nearest 2025–2026
 * dates, and says so: `exact: false` and a note naming the target, the number of
 * real questions in it, and the most complete paper the bank does have.
 */
export const runtime = "nodejs";
export const maxDuration = 60;

function keys(value: unknown): string {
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
    const mostComplete =
      [...catalogue.papers].sort((a, b) => b.total - a.total || a.date.localeCompare(b.date))[0] ?? null;
    return NextResponse.json(
      {
        years: [...REAL_PAPER_YEARS],
        papers: catalogue.papers,
        undated: catalogue.undated,
        mostComplete,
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

  const key = keys(body.key);
  if (!key) {
    return NextResponse.json({ error: "Pick a paper first." }, { status: 400 });
  }

  try {
    const result = await selectForExactPaper(key);
    // Same signature every other paper gets: it is what lets `by-ids` give the
    // questions back, and what the paper's stored state records.
    const sig = signQuestionIds(result.ids);
    return NextResponse.json({ ...result, sig }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof RangeError) {
      return NextResponse.json({ error: error.message, code: "unknown_paper" }, { status: 404 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not build that paper." },
      { status: 500 },
    );
  }
}
