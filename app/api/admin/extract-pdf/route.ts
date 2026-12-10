import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { GoogleGenAI, Type } from "@google/genai";
import { authenticateRequest } from "@/lib/supabase/server";
import { canonicalChapter, SUBJECT_SHORT } from "@/lib/syllabus";
import type { Difficulty, QuestionType, Session, Subject } from "@/lib/types";
import { SUBJECTS } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_PDF_BYTES = 20 * 1024 * 1024; // Gemini inline request limit

interface ExtractedRaw {
  statement_latex?: string;
  options?: { A?: string; B?: string; C?: string; D?: string } | null;
  correct_answer?: string;
  solution_latex?: string;
  year?: number;
  session?: string;
  exam_date?: string;
  shift?: string;
  difficulty?: string;
  type?: string;
  chapter?: string;
  concept?: string;
  concept_cluster?: string;
  requires_diagram?: boolean;
  diagram_description?: string;
  page_number?: number;
}

export interface ExtractedQuestion {
  id: string;
  year: number;
  session: Session;
  exam_date: string;
  shift: string;
  subject: Subject;
  chapter: string;
  concept: string;
  concept_cluster: string;
  type: QuestionType;
  difficulty: Difficulty;
  statement_latex: string;
  options_json: Record<string, string>;
  correct_answer: string;
  solution_latex: string;
  diagram_urls: string[];
  diagram_status: "none" | "attached" | "missing_original";
  source_ref: string;
  requires_diagram: boolean;
  diagram_description: string;
  page_number: number;
}

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          statement_latex: { type: Type.STRING },
          options: {
            type: Type.OBJECT,
            nullable: true,
            properties: {
              A: { type: Type.STRING, nullable: true },
              B: { type: Type.STRING, nullable: true },
              C: { type: Type.STRING, nullable: true },
              D: { type: Type.STRING, nullable: true },
            },
          },
          correct_answer: { type: Type.STRING },
          solution_latex: { type: Type.STRING },
          year: { type: Type.INTEGER },
          session: { type: Type.STRING },
          exam_date: { type: Type.STRING },
          shift: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          type: { type: Type.STRING },
          chapter: { type: Type.STRING },
          concept: { type: Type.STRING },
          concept_cluster: { type: Type.STRING },
          requires_diagram: { type: Type.BOOLEAN },
          diagram_description: { type: Type.STRING },
          page_number: { type: Type.INTEGER },
        },
        required: [
          "statement_latex",
          "correct_answer",
          "solution_latex",
          "year",
          "session",
          "difficulty",
          "type",
          "chapter",
          "concept",
          "concept_cluster",
          "requires_diagram",
          "diagram_description",
          "page_number",
        ],
        propertyOrdering: [
          "statement_latex",
          "options",
          "correct_answer",
          "solution_latex",
          "year",
          "session",
          "exam_date",
          "shift",
          "difficulty",
          "type",
          "chapter",
          "concept",
          "concept_cluster",
          "requires_diagram",
          "diagram_description",
          "page_number",
        ],
      },
    },
  },
  required: ["questions"],
} as const;

function buildPrompt(args: {
  subject: string;
  chapter: string;
  yearHint: string;
  sessionHint: string;
  shiftHint: string;
  examDateHint: string;
  fileName: string;
}): string {
  return `You are a meticulous exam-digitisation engine. The attached PDF is a chapter-wise collection of **authentic JEE Main (Paper 1) previous-year questions** for ${args.subject} — chapter: "${args.chapter}".

Extract EVERY question in the PDF into structured data. Follow these rules without exception:

1. VERBATIM STATEMENTS. Reproduce each question exactly as printed. Never paraphrase, simplify, "improve", complete or invent anything. Never add a question that is not visible in the PDF.
2. REMOVE ALL WATERMARK / BACKGROUND ARTEFACTS. Coaching-institute logos, faint diagonal or tiled watermarks, repeated background words, page headers/footers, "visit our website", QR codes, page numbers and store branding must NOT appear anywhere in statements, options, answers or solutions. If a watermark overlaps content, transcribe only the underlying question text.
3. MATHEMATICS & SCIENCE NOTATION. Write every formula, symbol, equation, chemical formula and reaction in LaTeX. Inline math must be wrapped in $...$ (single dollar). Display math must be wrapped in $$...$$. Use standard KaTeX-supported commands only (e.g. \\frac{}{}, \\sqrt{}, \\times, \\rightarrow, \\mathrm{H_2SO_4}, \\ce is NOT supported so write reactions as \\mathrm{...} \\rightarrow \\mathrm{...}). Escape backslashes correctly inside JSON. Do not use Markdown, HTML or Unicode maths symbols.
4. OPTIONS. For MCQ, keep all four options A–D verbatim (with their LaTeX). If the original prints options as (1)(2)(3)(4), map them to A,B,C,D. For numerical-value questions, set "options" to null and "type" to "NUMERICAL"; the statement must still end with the original numerical answer instruction.
5. ANSWERS. Use the official answer printed in the PDF (answer key / bold / circled). If no answer is printed anywhere in the PDF, set correct_answer to "" — never guess. For numerical questions give the exact number as printed.
6. SOLUTIONS. If the PDF includes official solutions, reproduce them step by step in LaTeX. If there are no printed solutions, set solution_latex to "" — DO NOT write your own solution.
7. METADATA. Determine year, session ("Session 1" or "Session 2"), exam_date (e.g. "27 Jan 2024"), shift (e.g. "Shift 1") from the paper headings, question tags or answer key. Use these fallbacks when a value is not printed: year=${args.yearHint || "the year in the PDF heading"}, session=${args.sessionHint || "Session 1"}, shift=${args.shiftHint || ""}, exam_date=${args.examDateHint || ""}. Chapter: only one of the official NTA chapters if clearly identifiable, otherwise "${args.chapter}".
8. DIFFICULTY. Classify as "Easy", "Moderate" or "Hard" using JEE Main norms (Hard = multi-concept, lengthy algebra).
9. CONCEPT TAGGING. concept = the single tested concept in 3–6 words. concept_cluster = a reusable recurring-concept label (2–4 words) that would group similar questions across years, e.g. "Projectile on incline", "Buffer pH", "Definite integral property".
10. DIAGRAMS. Set requires_diagram=true when the question refers to a figure, circuit, graph, ray diagram, apparatus or chemical structure that cannot be understood from text alone. Describe it briefly in diagram_description. Never redraw or describe it as an answer.
11. PAGE NUMBERS. Report the PDF page number (1-based) where each question appears so the admin can crop the original diagram.
12. If a question is illegible or missing options, skip it entirely rather than guessing.

Return JSON only, matching the provided schema. The source file is "${args.fileName}".`;
}

function normalizeSession(value: string | undefined, fallback: string): Session {
  const v = (value ?? "").toLowerCase();
  if (v.includes("2") || v.includes("second")) return "Session 2";
  if (v.includes("1") || v.includes("first")) return "Session 1";
  return fallback.toLowerCase().includes("2") ? "Session 2" : "Session 1";
}

function normalizeDifficulty(value: string | undefined): Difficulty {
  const v = (value ?? "").toLowerCase();
  if (v.startsWith("e")) return "Easy";
  if (v.startsWith("h")) return "Hard";
  return "Moderate";
}

function normalizeType(raw: ExtractedRaw): QuestionType {
  const hasOptions = Boolean(raw.options?.A && raw.options?.B);
  if (raw.type?.toUpperCase() === "NUMERICAL") return "NUMERICAL";
  return hasOptions ? "MCQ" : "NUMERICAL";
}

function makeId(subject: Subject, year: number, session: Session, statement: string): string {
  const hash = createHash("sha1")
    .update(`${subject}|${year}|${session}|${statement.replace(/\s+/g, " ").trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 8)
    .toUpperCase();
  return `${SUBJECT_SHORT[subject]}-${year}-${session === "Session 2" ? "S2" : "S1"}-${hash}`;
}

function cleanText(value: string | undefined): string {
  return (value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/^\s+|\s+$/g, "")
    .replace(/\n{3,}/g, "\n\n");
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!auth.isAdmin) {
    return NextResponse.json({ error: "Admin privileges required." }, { status: 403 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY is not configured on the server. Add it to .env.local (or your hosting environment) and restart the app.",
      },
      { status: 503 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }

  const file = form.get("file");
  const subject = String(form.get("subject") ?? "");
  const chapter = String(form.get("chapter") ?? "");
  const yearHint = String(form.get("year") ?? "");
  const sessionHint = String(form.get("session") ?? "");
  const shiftHint = String(form.get("shift") ?? "");
  const examDateHint = String(form.get("examDate") ?? "");
  const detectChapters = String(form.get("detectChapters") ?? "") === "true";

  if (!(file instanceof File)) return NextResponse.json({ error: "No PDF file uploaded." }, { status: 400 });
  if (!SUBJECTS.includes(subject as Subject)) return NextResponse.json({ error: "Invalid subject." }, { status: 400 });
  if (!chapter.trim()) return NextResponse.json({ error: "Chapter is required." }, { status: 400 });

  if (file.size > MAX_PDF_BYTES) {
    return NextResponse.json(
      { error: `PDF is ${(file.size / 1024 / 1024).toFixed(1)} MB. Split it into parts under 20 MB for extraction.` },
      { status: 413 },
    );
  }
  if (file.type && file.type !== "application/pdf") {
    return NextResponse.json({ error: "Only PDF files are accepted." }, { status: 415 });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const base64 = bytes.toString("base64");

  const ai = new GoogleGenAI({ apiKey });
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

  let rawQuestions: ExtractedRaw[] = [];
  let finishReason: string | undefined;

  try {
    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: "application/pdf", data: base64 } },
            {
              text: buildPrompt({
                subject: subject as Subject,
                chapter,
                yearHint,
                sessionHint,
                shiftHint,
                examDateHint,
                fileName: file.name,
              }),
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
        temperature: 0.1,
        topP: 0.95,
        maxOutputTokens: 65536,
      },
    });

    finishReason = response.candidates?.[0]?.finishReason;
    const text = response.text ?? "";
    if (!text.trim()) {
      return NextResponse.json(
        { error: "Gemini returned an empty response. The PDF may be scanned images without a text layer." },
        { status: 502 },
      );
    }
    const parsed = JSON.parse(text) as { questions?: ExtractedRaw[] };
    rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gemini extraction failed.";
    const status = /api key|permission|unauthor/i.test(message) ? 401 : 502;
    return NextResponse.json({ error: message }, { status });
  }

  const fallbackSession: Session = sessionHint.toLowerCase().includes("2") ? "Session 2" : "Session 1";
  const fallbackYear = Number(yearHint) || new Date().getFullYear();
  const warnings: string[] = [];
  if (finishReason && finishReason !== "STOP") {
    warnings.push(`Gemini stopped early (${finishReason}); the PDF may be too large for one pass. Split it and re-run.`);
  }

  const questions: ExtractedQuestion[] = [];
  const seen = new Set<string>();

  for (const raw of rawQuestions) {
    const statement = cleanText(raw.statement_latex);
    if (!statement || statement.length < 5) continue;

    const year = Number.isFinite(raw.year) && Number(raw.year) > 2000 ? Number(raw.year) : fallbackYear;
    const session = normalizeSession(raw.session, fallbackSession);
    const type = normalizeType(raw);
    const options: Record<string, string> = {};
    if (type === "MCQ") {
      for (const key of ["A", "B", "C", "D"] as const) {
        const value = cleanText(raw.options?.[key]);
        if (value) options[key] = value;
      }
      if (Object.keys(options).length < 2) continue; // reject malformed MCQ
    }

    let resolvedChapter = chapter.trim();
    if (detectChapters) {
      const detected = raw.chapter ? canonicalChapter(subject as Subject, raw.chapter) : null;
      if (detected) resolvedChapter = detected;
    }

    const id = makeId(subject as Subject, year, session, statement);
    if (seen.has(id)) continue;
    seen.add(id);

    const requiresDiagram = Boolean(raw.requires_diagram);
    questions.push({
      id,
      year,
      session,
      exam_date: cleanText(raw.exam_date) || examDateHint,
      shift: cleanText(raw.shift) || shiftHint,
      subject: subject as Subject,
      chapter: resolvedChapter,
      concept: cleanText(raw.concept).slice(0, 120),
      concept_cluster: cleanText(raw.concept_cluster).slice(0, 80),
      type,
      difficulty: normalizeDifficulty(raw.difficulty),
      statement_latex: statement,
      options_json: options,
      correct_answer: cleanText(raw.correct_answer),
      solution_latex: cleanText(raw.solution_latex),
      diagram_urls: [],
      diagram_status: requiresDiagram ? "missing_original" : "none",
      source_ref: [
        `JEE Main ${year} ${session}`,
        raw.shift ? `${raw.shift}` : shiftHint,
        `p.${raw.page_number ?? "?"}`,
        file.name,
      ]
        .filter(Boolean)
        .join(" · "),
      requires_diagram: requiresDiagram,
      diagram_description: cleanText(raw.diagram_description),
      page_number: Number(raw.page_number) || 0,
    });
  }

  const missingAnswers = questions.filter((q) => !q.correct_answer).length;
  if (missingAnswers) {
    warnings.push(
      `${missingAnswers} question(s) had no printed answer in the PDF — they are marked for manual review before publishing.`,
    );
  }
  const missingSolutions = questions.filter((q) => !q.solution_latex).length;
  if (missingSolutions) {
    warnings.push(`${missingSolutions} question(s) have no printed solution; nothing was invented.`);
  }

  return NextResponse.json({
    questions,
    model,
    count: questions.length,
    warnings,
    fileName: file.name,
  });
}
