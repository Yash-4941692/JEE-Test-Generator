import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { currentUserId, isAdminRequest } from "@/lib/api-auth";
import { questionIdsSignatureValid } from "@/lib/question-signature";
import { allowRequest, limitKey } from "@/lib/rate-limit";

/**
 * Hydration endpoint: the questions behind a paper the server already handed
 * out.
 *
 * Two ways in, and no third:
 *   1. a signed set — the ids plus the signature `/api/questions/select` issued
 *      with them, which proves this is a paper we chose, not a shopping list;
 *   2. an administrator, who is checking the bank rather than taking it.
 *
 * A guest who crafts `{"ids": ["PHY-COM-1", "PHY-COM-2", …]}` gets 403. That is
 * the point: ids are guessable, and this route is the only way to turn an id
 * into a statement now that `questions` is no longer readable from a browser.
 */
export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_IDS = 150;

const QUESTION_COLUMNS =
  "id,year,session,exam_date,shift,subject,chapter,concept,concept_cluster,type,difficulty,statement_latex,options_json,correct_answer,solution_latex,solution_status,diagram_urls,diagram_status,source_ref,created_at";

export async function POST(request: Request) {
  const admin = await isAdminRequest(request);
  const who = limitKey(request, await currentUserId(request));
  if (
    !admin &&
    (!allowRequest(`by-ids:${who}`, 40, 60_000) || !allowRequest(`by-ids-hour:${who}`, 400, 3_600_000))
  ) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and reload the paper." }, { status: 429 });
  }

  let body: { ids?: unknown; sig?: unknown };
  try {
    body = (await request.json()) as { ids?: unknown; sig?: unknown };
  } catch {
    return NextResponse.json({ error: "Expected JSON body." }, { status: 400 });
  }

  const ids = Array.from(
    new Set(
      (Array.isArray(body.ids) ? body.ids : [])
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  );
  if (!ids.length) return NextResponse.json({ questions: [] }, { status: 200 });
  if (ids.length > MAX_IDS) {
    return NextResponse.json(
      { error: `A paper holds at most ${MAX_IDS} questions.`, cap: MAX_IDS },
      { status: 400 },
    );
  }

  const signature = typeof body.sig === "string" ? body.sig : null;
  // An administrator never needs a signature: they may open any paper, including
  // the ones made before signatures existed.
  const allowed = admin || questionIdsSignatureValid(ids, signature);

  if (!allowed) {
    return NextResponse.json(
      {
        error:
          "This paper was not issued by the server. Generate the paper again to read its questions.",
        code: "unsigned",
      },
      { status: 403 },
    );
  }

  const { data, error } = await createAdminClient().from("questions").select(QUESTION_COLUMNS).in("id", ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ questions: data ?? [] }, { headers: { "cache-control": "no-store" } });
}
