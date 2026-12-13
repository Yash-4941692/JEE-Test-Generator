import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assessStatement } from "@/lib/question-quality";
import { stripExamHeader, type TextIssue } from "@/lib/text-quality";

export const runtime = "nodejs";
export const maxDuration = 60;

interface AuditItem {
  id: string;
  subject: string;
  chapter: string;
  year: number | null;
  excerpt: string;
  /** What the text would say with the banner taken off — the usual fix, shown, not applied. */
  stripped: string;
  issues: TextIssue[];
}

interface AuditPayload {
  scannedAt: string;
  total: number;
  readable: number;
  flagged: number;
  chapters: { subject: string; chapter: string; total: number; flagged: number }[];
  items: AuditItem[];
  truncated: boolean;
}

const TTL_MS = 5 * 60 * 1000;
let cache: { at: number; payload: AuditPayload } | null = null;

/**
 * The scan is memoised because it reads the whole bank — but an import has to be
 * visible immediately, so the client asks for `?refresh=1`, and no layer between
 * here and the browser is allowed to keep its own copy. A stale list after a
 * clean re-import is indistinguishable from the re-import having failed.
 */
function json(payload: AuditPayload) {
  return NextResponse.json(payload, {
    headers: { "Cache-Control": "no-store, max-age=0, must-revalidate" },
  });
}

/**
 * Reads the whole bank and says which statements a student should never see.
 *
 * This is the same check the paper generator now runs before it picks anything,
 * so the number here is not a warning about a possibility — it is the exact set
 * of questions that cannot reach a paper.
 */
export async function GET(request: Request) {
  // The audit shows excerpts of flagged statements. That is question text, so it
  // is for administrators only — the same reason the table is closed.
  const auth = await authenticateRequest(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!auth.isAdmin) return NextResponse.json({ error: "Administrators only." }, { status: 403 });

  const refresh = new URL(request.url).searchParams.get("refresh") === "1";
  if (!refresh && cache && Date.now() - cache.at < TTL_MS) {
    return json(cache.payload);
  }

  const client = createAdminClient();

  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client
      .from("questions")
      .select("id,subject,chapter,year,statement_latex")
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < pageSize) break;
  }

  const chapterMap = new Map<string, { subject: string; chapter: string; total: number; flagged: number }>();
  const items: AuditItem[] = [];
  let flagged = 0;

  for (const row of rows) {
    const subject = String(row.subject ?? "");
    const chapter = String(row.chapter ?? "");
    const key = `${subject}::${chapter}`;
    const bucket = chapterMap.get(key) ?? { subject, chapter, total: 0, flagged: 0 };
    bucket.total += 1;

    const statement = String(row.statement_latex ?? "");
    const issues = assessStatement(statement);
    if (issues.length) {
      bucket.flagged += 1;
      flagged += 1;
      items.push({
        id: String(row.id),
        subject,
        chapter,
        year: row.year === null || row.year === undefined ? null : Number(row.year),
        excerpt: statement.replace(/\s+/g, " ").slice(0, 260),
        stripped: stripExamHeader(statement).replace(/\s+/g, " ").slice(0, 260),
        issues,
      });
    }
    chapterMap.set(key, bucket);
  }

  const MAX_ITEMS = 400;
  const payload: AuditPayload = {
    scannedAt: new Date().toISOString(),
    total: rows.length,
    readable: rows.length - flagged,
    flagged,
    chapters: [...chapterMap.values()]
      .filter((c) => c.flagged > 0)
      .sort((a, b) => b.flagged - a.flagged || a.chapter.localeCompare(b.chapter)),
    items: items.slice(0, MAX_ITEMS),
    truncated: items.length > MAX_ITEMS,
  };

  cache = { at: Date.now(), payload };
  return json(payload);
}
