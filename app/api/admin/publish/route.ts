import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { canonicalChapter, chapterError } from "@/lib/syllabus";
import { assessStatement } from "@/lib/question-quality";
import { issueSummary } from "@/lib/text-quality";
import { SUBJECTS, type Difficulty, type QuestionType, type Session, type Subject } from "@/lib/types";
import { makeQuestionId } from "@/lib/question-id";
import { normalizeQuestionType, readQuestionDifficulty } from "@/lib/question-type";

export const runtime = "nodejs";

interface IncomingQuestion {
  id?: string;
  year?: number;
  session?: string;
  exam_date?: string;
  shift?: string;
  subject?: string;
  chapter?: string;
  concept?: string;
  concept_cluster?: string;
  type?: string;
  difficulty?: string;
  difficulty_level?: string;
  level?: string;
  complexity?: string;
  hardness?: string;
  diff?: string;
  statement_latex?: string;
  options_json?: Record<string, string>;
  correct_answer?: string;
  solution_latex?: string;
  solution_status?: string;
  diagram_urls?: string[];
  diagram_status?: string;
  source_ref?: string;
}

const SOLUTION_STATUSES = ["none", "official", "ai_verified", "ai_unverified", "ai_mismatch"] as const;

function normalizeSolutionStatus(value: string | undefined, solution: string): string {
  const v = String(value ?? "");
  if ((SOLUTION_STATUSES as readonly string[]).includes(v)) return v;
  return solution.trim() ? "official" : "none";
}

export async function POST(request: Request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: "Admin privileges required." }, { status: 403 });
  }
  const client = createAdminClient();

  let body: { questions?: IncomingQuestion[]; dryRun?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // A dry run answers the only question the importer needs before it writes
  // anything: is every row acceptable? Same rules, same error shape, no writes.
  const dryRun = body.dryRun === true;
  const incoming = Array.isArray(body.questions) ? body.questions : [];
  if (!incoming.length) return NextResponse.json({ error: "No questions supplied." }, { status: 400 });
  if (incoming.length > 500) {
    return NextResponse.json({ error: "Publish at most 500 questions per request." }, { status: 413 });
  }

  const errors: { index: number; id?: string; message: string }[] = [];
  const rows: Record<string, unknown>[] = [];
  const difficultyMix = { Easy: 0, Moderate: 0, Hard: 0 };
  const unrecognised = new Map<string, number>();

  incoming.forEach((q, index) => {
    const subject = String(q.subject ?? "");
    if (!SUBJECTS.includes(subject as Subject)) {
      errors.push({ index, id: q.id, message: `Invalid subject "${subject}"` });
      return;
    }
    const canonical = canonicalChapter(subject as Subject, String(q.chapter ?? ""));
    if (!canonical) {
      errors.push({ index, id: q.id, message: chapterError(subject as Subject, String(q.chapter ?? "")) });
      return;
    }
    const statement = String(q.statement_latex ?? "").trim();
    if (statement.length < 5) {
      errors.push({ index, id: q.id, message: "Statement is empty" });
      return;
    }
    // A statement that still carries the exam banner, OCR dust or broken
    // symbols cannot be repaired by the reader, so it is refused here rather
    // than published and hidden later. The reason names what was found.
    const textIssues = assessStatement(statement);
    if (textIssues.length) {
      errors.push({
        index,
        id: q.id,
        message: `Statement looks corrupted (${issueSummary(textIssues)}). Fix the text and publish again.`,
      });
      return;
    }
    const options = (q.options_json ?? {}) as Record<string, string>;
    // Accept "NUMERICAL", "Numerical", "NUM", "Numeric", "Integer", "NAT", … — anything the
    // import format might plausibly call a numerical question.
    const type: QuestionType = normalizeQuestionType(q.type, options);
    if (type === "MCQ" && Object.keys(options).filter((k) => ["A", "B", "C", "D"].includes(k) && options[k]).length < 2) {
      errors.push({ index, id: q.id, message: "MCQ needs at least two options" });
      return;
    }
    const correct = String(q.correct_answer ?? "").trim();
    if (!correct) {
      errors.push({ index, id: q.id, message: "Official answer is required (no guessing allowed)" });
      return;
    }
    const year = Number(q.year);
    if (!Number.isFinite(year) || year < 2002 || year > 2100) {
      errors.push({ index, id: q.id, message: "Year must be between 2002 and 2100" });
      return;
    }
    const session: Session = q.session === "Session 2" ? "Session 2" : "Session 1";
    const reading = readQuestionDifficulty(q as unknown as Record<string, unknown>);
    const difficulty: Difficulty = reading.value;
    difficultyMix[difficulty] += 1;
    if (!reading.recognised) {
      const label = reading.raw || "(missing)";
      unrecognised.set(label, (unrecognised.get(label) ?? 0) + 1);
    }

    const diagrams = Array.isArray(q.diagram_urls) ? q.diagram_urls.filter((u) => typeof u === "string") : [];
    let diagramStatus: "none" | "attached" | "missing_original";
    if (diagrams.length) diagramStatus = "attached";
    else if (q.diagram_status === "missing_original") diagramStatus = "missing_original";
    else diagramStatus = "none";

    const id = String(q.id || "").trim() || makeQuestionId(subject as Subject, year, session, statement);

    rows.push({
      id,
      year,
      session,
      exam_date: String(q.exam_date ?? ""),
      shift: String(q.shift ?? ""),
      subject,
      chapter: canonical,
      concept: String(q.concept ?? "").slice(0, 200),
      concept_cluster: String(q.concept_cluster ?? "").slice(0, 120),
      type,
      difficulty,
      statement_latex: statement,
      options_json: type === "MCQ" ? options : {},
      correct_answer: correct,
      solution_latex: String(q.solution_latex ?? ""),
      solution_status: normalizeSolutionStatus(q.solution_status, String(q.solution_latex ?? "")),
      diagram_urls: diagrams,
      diagram_status: diagramStatus,
      source_ref: String(q.source_ref ?? "").slice(0, 400),
    });
  });

  if (errors.length) {
    return NextResponse.json(
      { error: `${errors.length} question(s) failed validation.`, errors },
      { status: 422 },
    );
  }

  const ids = rows.map((r) => r.id as string);
  const { data: existing, error: existingError } = await client
    .from("questions")
    .select("id")
    .in("id", ids);
  if (existingError) return NextResponse.json({ error: existingError.message }, { status: 500 });
  const existingIds = new Set((existing ?? []).map((r) => r.id as string));

  if (dryRun) {
    return NextResponse.json({
      ok: true,
      dryRun: true,
      inserted: ids.filter((id) => !existingIds.has(id)).length,
      updated: ids.filter((id) => existingIds.has(id)).length,
      total: rows.length,
      difficultyMix,
      unrecognisedDifficulties: [...unrecognised.keys()].slice(0, 8),
    });
  }

  const { error: upsertError } = await client
    .from("questions")
    .upsert(rows, { onConflict: "id", ignoreDuplicates: false });

  if (upsertError) return NextResponse.json({ error: upsertError.message }, { status: 500 });

  return NextResponse.json({
    ok: true,
    inserted: ids.filter((id) => !existingIds.has(id)).length,
    updated: ids.filter((id) => existingIds.has(id)).length,
    total: rows.length,
    difficultyMix,
    unrecognisedDifficulties: [...unrecognised.keys()].slice(0, 8),
  });
}
