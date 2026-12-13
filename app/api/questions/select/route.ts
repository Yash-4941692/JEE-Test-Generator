import { NextResponse } from "next/server";
import { MAX_QUESTIONS, selectForMock, selectForPaper, type SelectRequest } from "@/lib/pool-select";
import { signQuestionIds } from "@/lib/question-signature";
import { allowRequest, limitKey } from "@/lib/rate-limit";
import { currentUserId, isAdminRequest } from "@/lib/api-auth";
import { recentlyUsedQuestionIds } from "@/lib/paper-history";

/**
 * The only way a paper or a mock gets its questions.
 *
 * The request describes the scope (chapters, years, mix). The answer contains
 * exactly the chosen question ids — never the pool they came from. The hard
 * ceiling is enforced here, before any row is read, so a crafted request cannot
 * ask for more than a paper's worth of the bank.
 */
export const runtime = "nodejs";
export const maxDuration = 60;

function readYears(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const years = value
    .map((year) => Number(year))
    .filter((year) => Number.isInteger(year) && year >= 1990 && year <= 2100);
  return years.length ? [...new Set(years)] : null;
}

/** Ids a guest says they have already seen. Their own draw, their own loss. */
function readSeen(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((id): id is string => typeof id === "string")
    .filter((id) => id.length > 0 && id.length <= 64)
    .slice(0, 4000);
}

function readKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((key): key is string => typeof key === "string")
    .map((key) => key.trim())
    .filter((key) => key.includes("::"))
    .slice(0, 400);
}

export async function POST(request: Request) {
  // A student asks for a handful of papers an hour. A script that wants the
  // whole bank has to draw it 150 random questions at a time, so slowing the
  // draw is what makes that pointless rather than instant.
  // Limits are for strangers. The owner runs this site and can draw as much as
  // they like, as often as they like.
  const owner = await isAdminRequest(request);
  const userId = await currentUserId(request);
  const who = limitKey(request, userId);
  if (!owner && (!allowRequest(`select:${who}`, 20, 60_000) || !allowRequest(`select-hour:${who}`, 60, 3_600_000))) {
    return NextResponse.json({ error: "Too many requests. Try again in a little while." }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Expected JSON body." }, { status: 400 });
  }

  const target = body.target === "mock" ? "mock" : "paper";
  const keys = readKeys(body.keys);
  if (!keys.length) {
    return NextResponse.json({ error: "Select at least one chapter first." }, { status: 400 });
  }

  const payload: SelectRequest = {
    keys,
    years: readYears(body.years),
    target,
    mode: typeof body.mode === "string" ? (body.mode as SelectRequest["mode"]) : "practice",
    count: Number(body.count) || 0,
    mcq: body.mcq === undefined ? undefined : Number(body.mcq) || 0,
    numerical: body.numerical === undefined ? undefined : Number(body.numerical) || 0,
    chapterAccuracy:
      body.chapterAccuracy && typeof body.chapterAccuracy === "object"
        ? (body.chapterAccuracy as SelectRequest["chapterAccuracy"])
        : undefined,
    allowPartial: Boolean(body.allowPartial),
    seed: Number.isFinite(Number(body.seed)) ? Number(body.seed) : undefined,
  };

  // Server-side flags: the body can never ask for either.
  payload.unlimited = owner;
  if (target === "paper") {
    // Signed-in readers are remembered by the database; guests send the ids
    // from the papers their browser still holds.
    const remembered = await recentlyUsedQuestionIds(userId);
    payload.avoid = [...new Set([...remembered, ...readSeen(body.seen)])];
  }

  const wanted = (payload.mcq ?? 0) + (payload.numerical ?? 0) || (payload.count ?? 0);
  if (target === "paper" && !owner && wanted > MAX_QUESTIONS) {
    return NextResponse.json(
      {
        error: `A paper can hold at most ${MAX_QUESTIONS} questions.`,
        cap: MAX_QUESTIONS,
      },
      { status: 400 },
    );
  }

  try {
    const result = target === "mock" ? await selectForMock(payload) : await selectForPaper(payload);
    // The signature is what lets this paper reload tomorrow: it proves the ids
    // came from us. It is stored with the paper and sent back to `by-ids`.
    const sig = result.ids.length ? signQuestionIds(result.ids) : "";
    return NextResponse.json(
      { ...result, sig },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof RangeError) {
      return NextResponse.json({ error: error.message, cap: MAX_QUESTIONS }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not choose questions." },
      { status: 500 },
    );
  }
}
