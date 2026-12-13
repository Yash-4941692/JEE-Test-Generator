import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { allowRequest, limitKey } from "@/lib/rate-limit";
import { currentUserId, isAdminRequest } from "@/lib/api-auth";

/**
 * (`coverage/` is a test-report directory in .gitignore, so this route is
 * named `coverage-map` rather than fighting the ignore rule.)
 *
 * Which papers exist, and nothing about what is in them: year, session, subject
 * and chapter. The coverage page needs this to draw a matrix; the questions
 * themselves stay behind `by-ids`.
 */
export const runtime = "nodejs";
export const maxDuration = 30;

const PAGE = 1000;
const MAX_ROWS = 60_000;

export async function GET(request: Request) {
  if (!(await isAdminRequest(request)) && !allowRequest(`coverage:${limitKey(request, await currentUserId(request))}`, 30, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const client = createAdminClient();
  const rows: Array<{ year: number; session: string; subject: string; chapter: string }> = [];

  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await client
      .from("questions")
      .select("year,session,subject,chapter")
      .order("year", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < PAGE) break;
  }

  return NextResponse.json(
    { rows },
    { headers: { "cache-control": "public, max-age=300, s-maxage=3600" } },
  );
}
