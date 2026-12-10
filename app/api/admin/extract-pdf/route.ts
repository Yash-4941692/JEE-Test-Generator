import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { Type } from "@google/genai";
import { authenticateRequest } from "@/lib/supabase/server";
import { canonicalChapter, SUBJECT_SHORT, SYLLABUS } from "@/lib/syllabus";
import { activeModel, generateJson, GeminiBusyError } from "@/lib/gemini";
import { countPdfPages, slicePdf } from "@/lib/pdf/slice";
import type { Difficulty, QuestionType, Session, SolutionStatus, Subject } from "@/lib/types";
import { SUBJECTS } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_PDF_BYTES = 20 * 1024 * 1024; // Gemini inline request limit

interface ExtractedRaw {
  statement_latex?: string;
  options?: { A?: string; B?: string; C?: string; D?: string } | null;
  correct_answer?: string;
  solution_latex?: string;
  subject?: string;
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
  question_number?: number;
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
  solution_status: SolutionStatus;
  diagram_urls: string[];
  diagram_status: "none" | "attached" | "missing_original";
  source_ref: string;
  requires_diagram: boolean;
  diagram_description: string;
  page_number: number;
  /** Number printed beside the question in the PDF (0 when not printed). Used to match the answer key. */
  question_number: number;
  /** Human-readable reasons this draft needs a look before publishing. */
  review_flags: string[];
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
          subject: { type: Type.STRING },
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
          question_number: { type: Type.INTEGER },
        },
        required: [
          "question_number",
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
          "question_number",
        ],
        propertyOrdering: [
          "question_number",
          "statement_latex",
          "options",
          "correct_answer",
          "solution_latex",
          "subject",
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
          "question_number",
        ],
      },
    },
  },
  required: ["questions"],
} as const;

/**
 * Deliberately loose schema used by the rescue pass. Requiring every metadata field
 * (year, session, concept, chapter, ...) can make the model give up and answer with an
 * empty array on awkward PDFs, so the second attempt only insists on the statement.
 */
const RESCUE_SCHEMA = {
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
          correct_answer: { type: Type.STRING, nullable: true },
          solution_latex: { type: Type.STRING, nullable: true },
          year: { type: Type.INTEGER, nullable: true },
          exam_date: { type: Type.STRING, nullable: true },
          shift: { type: Type.STRING, nullable: true },
          chapter: { type: Type.STRING, nullable: true },
          concept: { type: Type.STRING, nullable: true },
          concept_cluster: { type: Type.STRING, nullable: true },
          requires_diagram: { type: Type.BOOLEAN, nullable: true },
          diagram_description: { type: Type.STRING, nullable: true },
          page_number: { type: Type.INTEGER, nullable: true },
          question_number: { type: Type.INTEGER, nullable: true },
        },
        required: ["statement_latex"],
        propertyOrdering: [
          "question_number",
          "page_number",
          "statement_latex",
          "options",
          "correct_answer",
          "solution_latex",
          "year",
          "exam_date",
          "shift",
          "chapter",
          "concept",
          "concept_cluster",
          "requires_diagram",
          "diagram_description",
        ],
      },
    },
  },
  required: ["questions"],
} as const;

/** Cheap structural probe of the raw PDF bytes: page count + whether a text layer exists. */
function inspectPdf(bytes: Buffer): { pages: number | null; hasTextLayer: boolean; encrypted: boolean } {
  const latin = bytes.toString("latin1");
  const pages = (latin.match(/\/Type\s*\/Page[^s]/g) ?? []).length || null;
  const hasFonts = /\/Font/.test(latin) || /\/FontFile\d?/.test(latin);
  // A PDF with no fonts at all is almost always a scan (pure images) — vision only.
  return { pages, hasTextLayer: hasFonts, encrypted: /\/Encrypt\s/.test(latin) };
}

/** Compact official chapter catalogue so the model can only pick real chapters. */
function chapterCatalogue(): string {
  return SUBJECTS.map(
    (subject) => `${subject}: ${SYLLABUS[subject].map((c) => c.name).join(" | ")}`,
  ).join("\n");
}

const RULES = `1. VERBATIM STATEMENTS. Reproduce each question exactly as printed. Never paraphrase, simplify, "improve", complete or invent anything. Never add a question that is not visible in the PDF.
2. REMOVE ALL WATERMARK / BACKGROUND ARTEFACTS. Coaching-institute logos, faint diagonal or tiled watermarks, repeated background words, page headers/footers, "visit our website", QR codes, page numbers and store branding must NOT appear anywhere in statements, options, answers or solutions. If a watermark overlaps content, transcribe only the underlying question text.
3. MATHEMATICS & SCIENCE NOTATION. Write every formula, symbol, equation, chemical formula and reaction in LaTeX. Inline math must be wrapped in $...$ (single dollar). Display math must be wrapped in $$...$$. Use standard KaTeX-supported commands only (e.g. \\frac{}{}, \\sqrt{}, \\times, \\rightarrow, \\mathrm{H_2SO_4}, \\ce is NOT supported so write reactions as \\mathrm{...} \\rightarrow \\mathrm{...}). Escape backslashes correctly inside JSON. Do not use Markdown, HTML or Unicode maths symbols.
4. OPTIONS. For MCQ, keep all four options A–D verbatim (with their LaTeX). If the original prints options as (1)(2)(3)(4), map them to A,B,C,D. For numerical-value questions, set "options" to null and "type" to "NUMERICAL"; the statement must still end with the original numerical answer instruction.
5. QUESTION NUMBERS. Set question_number to the number printed beside the question ("Q12." -> 12, "12." -> 12). Use 0 only when the PDF prints no numbers. Question numbers are what the answer key is matched against, so never guess and never renumber.
5b. ANSWERS. Use the official answer printed in the PDF (answer key / bold / circled). If no answer is printed anywhere in the PDF, set correct_answer to "" — never guess. For numerical questions give the exact number as printed.
6. SOLUTIONS. If the PDF includes official solutions, reproduce them step by step in LaTeX. If there are no printed solutions, set solution_latex to "" — DO NOT write your own solution here.
8. DIFFICULTY. Classify as "Easy", "Moderate" or "Hard" using JEE Main norms (Hard = multi-concept, lengthy algebra).
9. CONCEPT TAGGING. concept = the single tested concept in 3–6 words. concept_cluster = a reusable recurring-concept label (2–4 words) that would group similar questions across years, e.g. "Projectile on incline", "Buffer pH", "Definite integral property".
10. DIAGRAMS. Set requires_diagram=true when the question refers to a figure, circuit, graph, ray diagram, apparatus or chemical structure that cannot be understood from text alone. Describe it briefly in diagram_description. Never redraw or describe it as an answer.
11. PAGE NUMBERS. Report the PDF page number (1-based) where each question appears so the admin can crop the original diagram.
12. THIS PDF WAS PRINTED FROM A WEBSITE. Its chrome is not content: drop "ExamGOAL", "PYQ PDF", "Open solution", "Keep practising on the ExamGOAL app", "Free · With answer key", QR codes, page URLs, "Google Play"/"GET IT ON" badges, the "Solve / Check / Understand" explainer, and any repeated chapter banner. Start the statement at the first word of the actual question.
13. THE MATHS IN THIS PDF IS DRAWN, NOT TYPED. Symbols, equations and options are rendered as images/vector art, so the file's text layer has holes like "A new unit ( ) of length". Read the page VISUALLY and reconstruct every symbol in LaTeX — never leave an empty ( ), never write "figure shows", never drop an option because its text was not machine-readable.
14. COMPLETENESS. Copy each statement through to its final line (including the question mark and any trailing instruction) before moving on. A statement must never stop mid-sentence, and every MCQ keeps all four options A–D. If a question genuinely cannot be read, skip it rather than inventing text.`;

const CHAPTER_CATALOGUE = chapterCatalogue();

function pageRangeNote(pageRange: string): string {
  if (!pageRange) return "";
  return `\n\nPAGE RANGE — IMPORTANT. Extract ONLY the questions that appear on PDF pages ${pageRange} (1-based, printed page numbers in the file footer may differ). Completely ignore questions on any other page, and do not mention the restriction in the output.`;
}

/**
 * Used instead of pageRangeNote when the window really is a 10-page extract: the model must still
 * report the ORIGINAL page number so diagram cropping and the review list line up.
 */
function slicedPageNote(offset: number, count: number): string {
  return `\n\nPAGE OFFSET — IMPORTANT. This file is an extract of original pages ${offset}-${offset + count - 1} from a larger PDF: its page 1 is original page ${offset}. Everything in the file is in scope. Report page_number as the ORIGINAL page number (add ${offset - 1} to the page you are looking at).`;
}

/**
 * Rescue pass: used automatically when the careful pass returns zero questions.
 * It drops the chapter catalogue and the per-question metadata rules, so the model
 * has nothing left to fail on — it only has to transcribe what it can see.
 */
function buildRescuePrompt(args: { mode: "chapter" | "combined"; subject: string; chapter: string; fileName: string; pageNote: string }): string {
  const scope =
    args.mode === "chapter"
      ? `This PDF is a chapter-wise collection of JEE Main previous-year questions for ${args.subject} — chapter "${args.chapter}".`
      : `This PDF is a combined JEE Main previous-year question bank${args.subject === "Auto" ? "" : ` for ${args.subject}`}.`;
  return `You are transcribing an exam PDF into JSON. ${scope} Source file: "${args.fileName}".

The PDF may be a scan or a page of images: read the pages with your vision, do not complain about the lack of a text layer.

TASK: output every question you can see, in reading order. This is the only goal — do not summarise, do not skip "hard" questions, do not explain, do not return an empty list.
- statement_latex: the question text exactly as printed, watermarks/headers/logos removed, maths in KaTeX LaTeX ($...$ inline, $$...$$ display).
- options: {"A":"...","B":"...","C":"...","D":"..."} for MCQ, null for numerical-value questions.
- correct_answer: the answer printed in the key/bold/circled; "" if this PDF prints no answer.
- solution_latex: only if the PDF prints a solution, otherwise "".
- year / exam_date / shift: copy whatever is printed next to THAT question, otherwise leave blank.
- chapter / concept: best guess, blank if unsure.
- page_number: the PDF page (1-based) the question is on.

Every field except statement_latex is optional. Returning one question is far better than returning none.${args.pageNote}

Return JSON only: {"questions":[...]}.`;
}

function buildChapterPrompt(args: {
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

${RULES}

7. PER-QUESTION METADATA. This file is a chapter compilation that spans MANY years, so every question has its OWN year: read it from the tag, heading, table column or footnote printed beside THAT question (e.g. "JEE Main 2023 (Jan 25, Shift 2)", "AIEEE 2015"). Never copy a neighbour's year and never apply one year to the whole file.
   - year = the 4-digit exam year of that question; session = "Session 1" (January paper) or "Session 2" (April paper); exam_date = the printed date like "25 Jan 2023" when present else ""; shift = the printed shift like "Shift 2" else "".
   - Fallbacks only when nothing is printed: year=${args.yearHint || "the year of the closest printed tag"}, session=${args.sessionHint || "Session 1"}, shift=${args.shiftHint || ""}, exam_date=${args.examDateHint || ""}. The server flags any question whose year had to be guessed.
   - Chapter: "${args.chapter}" unless a question clearly belongs to another official NTA chapter of the same subject, in which case name that chapter exactly.

Return JSON only, matching the provided schema. The source file is "${args.fileName}".`;
}

function buildCombinedPrompt(args: { subject: string; fileName: string }): string {
  const subjectRule =
    args.subject === "Auto"
      ? `This PDF may mix subjects. Decide the subject of EACH question yourself and set "subject" to exactly one of: Physics, Chemistry, Mathematics.`
      : `Every question in this PDF belongs to **${args.subject}**; set "subject" to "${args.subject}" for every question.`;

  return `You are a meticulous exam-digitisation engine. The attached PDF is a **combined previous-year question bank** for JEE Main (Paper 1). It is NOT organised per year and NOT necessarily organised per chapter: it contains questions from MANY years, sessions and shifts, each tagged in the document with its own year / date / shift / paper reference.

${subjectRule}

Extract EVERY question in the PDF into structured data. Follow these rules without exception:

${RULES}

7. PER-QUESTION METADATA — THIS IS THE MOST IMPORTANT RULE FOR THIS FILE.
   - Each question carries its own year in the PDF (heading, tag, table column, footnote like "JEE Main 2023 (Jan 25, Shift 2)" or "AIEEE 2015"). Read it for THAT question only. Never copy the year of a neighbouring question, and never default the whole file to one year.
   - year = 4-digit exam year. session = "Session 1" (January paper / Shift-1-style tags) or "Session 2" (April paper), best effort from the tag. exam_date = the printed date like "25 Jan 2023" when present, else "". shift = the printed shift like "Shift 2", else "".
   - If a question truly has no printed year anywhere, set year to the closest year printed in its section and mention nothing else — the server flags it for review.
10b. CHAPTER TAGGING. Assign each question to exactly ONE official NTA chapter **of its own subject**, copied character-for-character from this catalogue:
${CHAPTER_CATALOGUE}
   If no chapter fits confidently, still choose the closest official name — never invent a chapter name, never write a topic or sub-topic name.

Return JSON only, matching the provided schema. The source file is "${args.fileName}".`;
}

const ANSWER_KEY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question_number: { type: Type.INTEGER },
          answer: { type: Type.STRING },
        },
        required: ["question_number", "answer"],
        propertyOrdering: ["question_number", "answer"],
      },
    },
  },
  required: ["items"],
} as const;

/**
 * Dedicated answer-key reader. These PDFs print the key as a plain table at the back, which the
 * per-page extractors never see, so a separate agent transcribes it and the server maps it onto
 * the questions by their printed number. Nothing is guessed: an entry the PDF does not print
 * stays missing and is flagged.
 */
function buildAnswerKeyPrompt(fileName: string): string {
  return `The attached PDF ("${fileName}") is a chapter-wise JEE Main question bank. Its last pages contain the printed ANSWER KEY (a table like "1. B 2. A 3. C ..." and a separate numerical list).

Transcribe that key exactly. Return one item per numbered answer:
- question_number = the number printed before the answer (1, 2, 3, ...).
- answer = the printed answer, trimmed: an option letter "A"|"B"|"C"|"D" for MCQ, or the exact printed value for a numerical question (e.g. "1.3", "-2", "25").

Rules: copy only what is printed — never solve a question yourself, never invent an entry, never renumber. Skip entries whose answer is not printed (e.g. "Scan QR"). If the PDF has no answer key at all, return an empty list.

Return JSON only: {"items":[...]}.`;
}

function normalizeSession(value: string | undefined, fallback: string): Session {
  const v = (value ?? "").toLowerCase();
  if (v.includes("2") || v.includes("second") || v.includes("april")) return "Session 2";
  if (v.includes("1") || v.includes("first") || v.includes("jan")) return "Session 1";
  return fallback.toLowerCase().includes("2") ? "Session 2" : "Session 1";
}

function normalizeDifficulty(value: string | undefined): Difficulty {
  const v = (value ?? "").toLowerCase();
  if (v.startsWith("e")) return "Easy";
  if (v.startsWith("h")) return "Hard";
  return "Moderate";
}

function normalizeType(raw: ExtractedRaw): QuestionType {
  // Trust the printed question type: an MCQ whose option text could not be read is still an MCQ,
  // it just needs its options filled in during review (it is flagged, never silently dropped).
  const declared = (raw.type ?? "").toUpperCase();
  if (declared.startsWith("MCQ")) return "MCQ";
  if (declared.startsWith("NUM")) return "NUMERICAL";
  const hasOptions = Boolean(raw.options?.A || raw.options?.B);
  if (hasOptions) return "MCQ";
  return declared ? "MCQ" : "NUMERICAL";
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

function resolveSubject(rawValue: string | undefined, fallback: Subject | "Auto"): Subject | null {
  if (fallback !== "Auto") return fallback;
  const v = (rawValue ?? "").toLowerCase();
  if (v.startsWith("phy")) return "Physics";
  if (v.startsWith("che") || v.startsWith("chem")) return "Chemistry";
  if (v.startsWith("mat") || v.startsWith("math")) return "Mathematics";
  return null;
}

/** Runs `worker` over `items` with a fixed concurrency, preserving input order. */
async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      out[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return out;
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
  const mode = String(form.get("mode") ?? "chapter") === "combined" ? "combined" : "chapter";
  const rawSubject = String(form.get("subject") ?? "");
  const subjectInput: Subject | "Auto" =
    rawSubject === "Auto" ? "Auto" : SUBJECTS.includes(rawSubject as Subject) ? (rawSubject as Subject) : "Physics";
  const chapter = String(form.get("chapter") ?? "");
  const yearHint = String(form.get("year") ?? "");
  const sessionHint = String(form.get("session") ?? "");
  const shiftHint = String(form.get("shift") ?? "");
  const examDateHint = String(form.get("examDate") ?? "");
  const detectChapters = mode === "combined" || String(form.get("detectChapters") ?? "") === "true";
  // Optional "1-15" / "3,4,9" restriction used when a big PDF has to be extracted in slices.
  const pageRange = String(form.get("pages") ?? "")
    .replace(/[^0-9,\-\s]/g, "")
    .trim()
    .slice(0, 40);

  if (!(file instanceof File)) return NextResponse.json({ error: "No PDF file uploaded." }, { status: 400 });
  if (subjectInput === "Auto" && mode !== "combined") {
    return NextResponse.json(
      { error: "Auto-detect subject is only available for a combined PDF." },
      { status: 400 },
    );
  }
  if (mode === "chapter" && !chapter.trim()) {
    return NextResponse.json({ error: "Chapter is required for a single-chapter PDF." }, { status: 400 });
  }

  if (file.size > MAX_PDF_BYTES) {
    return NextResponse.json(
      { error: `PDF is ${(file.size / 1024 / 1024).toFixed(1)} MB. Split it into parts under 20 MB for extraction.` },
      { status: 413 },
    );
  }
  if (file.type && file.type !== "application/pdf") {
    return NextResponse.json({ error: "Only PDF files are accepted." }, { status: 415 });
  }

  const fileName = file.name;
  const bytes = Buffer.from(await file.arrayBuffer());
  // A truncated upload (or a .pdf extension on something else) makes Gemini answer with an
  // empty list, which used to look identical to "no questions in this PDF".
  if (bytes.length < 1024 || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return NextResponse.json(
      {
        error: `"${file.name}" (${(bytes.length / 1024).toFixed(0)} KB) is not a valid PDF — it does not start with %PDF. Re-save it from the original source and upload again.`,
        diagnostics: { pdfBytes: bytes.length, looksLikePdf: false },
      },
      { status: 415 },
    );
  }
  const base64 = bytes.toString("base64");
  const pdf = inspectPdf(bytes);

  const pdfPart = { inlineData: { mimeType: "application/pdf", data: base64 } };

  const detailedPrompt = (note: string) =>
    (mode === "combined"
      ? buildCombinedPrompt({ subject: subjectInput, fileName: file.name })
      : buildChapterPrompt({
          subject: subjectInput as Subject,
          chapter,
          yearHint,
          sessionHint,
          shiftHint,
          examDateHint,
          fileName: file.name,
        })) + note;

  const loosePrompt = (note: string) =>
    buildRescuePrompt({
      mode,
      subject: mode === "combined" ? "Auto" : (subjectInput as string),
      chapter,
      fileName: file.name,
      pageNote: note,
    });

  const sliceCache = new Map<string, Buffer | null>();
  /**
   * The PDF part for a window. A window gets its own 10-page extract — sending the whole 64-page
   * file to every window burned the model's per-minute token budget, which is why five of seven
   * windows used to come back empty.
   */
  async function pdfForRange(range: string): Promise<{ part: unknown; note: string }> {
    if (!range) return { part: pdfPart, note: "" };
    const [from, to] = range.split("-").map((value) => Number(value));
    if (!from || !to || to < from) return { part: pdfPart, note: pageRangeNote(range) };
    let sliced = sliceCache.get(range);
    if (sliced === undefined) {
      sliced = await slicePdf(bytes, from, to);
      sliceCache.set(range, sliced);
    }
    if (!sliced) return { part: pdfPart, note: pageRangeNote(range) };
    return {
      part: { inlineData: { mimeType: "application/pdf", data: sliced.toString("base64") } },
      note: slicedPageNote(from, to),
    };
  }

  const pageCount = (await countPdfPages(bytes)) ?? pdf.pages ?? 0;
  const SLICE_PAGES = 10;
  const MAX_SLICES = 10;
  const CONCURRENCY = 4;
  const DEADLINE_MS = 215_000;
  const startedAt = Date.now();

  let rawQuestions: ExtractedRaw[] = [];
  let finishReason: string | undefined;
  let model = activeModel();
  let slicesAttempted = 0;
  let anySuccess = false;
  let firstError: unknown = null;
  const passLog: Array<Record<string, unknown>> = [];

  /**
   * One extraction attempt over a page range ("" = the whole file).
   * Attempt 1 is the careful prompt; attempt 2 is the loose "just transcribe it" prompt, so a
   * slice that comes back empty is automatically re-tried by a second, weaker-rules call.
   */
  async function extractRange(range: string, round = 1): Promise<ExtractedRaw[]> {
    const label = (range ? `pages ${range}` : "whole file") + (round > 1 ? ` (round ${round})` : "");
    if (Date.now() - startedAt > DEADLINE_MS) {
      passLog.push({ pass: label, skipped: "time budget reached" });
      return [];
    }
    const { part, note } = await pdfForRange(range);
    const attempts = [
      { prompt: detailedPrompt(note), schema: RESPONSE_SCHEMA, temperature: 0.1, retry: false },
      { prompt: loosePrompt(note), schema: RESCUE_SCHEMA, temperature: 0.2, retry: true },
    ];
    for (const attempt of attempts) {
      try {
        const result = await generateJson<{ questions?: ExtractedRaw[] }>({
          parts: [part, { text: attempt.prompt }],
          schema: attempt.schema as never,
          temperature: attempt.temperature,
          topP: 0.95,
          maxOutputTokens: 65536,
        });
        anySuccess = true;
        model = result.model;
        finishReason = result.finishReason;
        const found = Array.isArray(result.data?.questions) ? (result.data.questions as ExtractedRaw[]) : [];
        passLog.push({
          pass: attempt.retry ? `${label} (retry)` : label,
          model: result.model,
          finishReason: result.finishReason ?? null,
          returned: found.length,
          promptTokens: result.usage?.promptTokens ?? null,
          outputTokens: result.usage?.outputTokens ?? null,
          thoughtTokens: result.usage?.thoughtTokens ?? null,
        });
        if (found.length) return found;
      } catch (error) {
        if (!firstError) firstError = error;
        passLog.push({
          pass: attempt.retry ? `${label} (retry)` : label,
          error: error instanceof Error ? error.message : "Gemini extraction failed.",
        });
        if (error instanceof GeminiBusyError) return [];
      }
    }
    return [];
  }

  // A 64-page chapter PDF holds ~280 questions, far more than one response can carry, so a big
  // file is extracted in parallel page slices from the start instead of one doomed whole-file call.
  const ranges: string[] = [];
  if (pageRange) {
    ranges.push(pageRange);
  } else if (pageCount > SLICE_PAGES) {
    for (let startPage = 1; startPage <= pageCount && ranges.length < MAX_SLICES; startPage += SLICE_PAGES) {
      ranges.push(`${startPage}-${Math.min(pageCount, startPage + SLICE_PAGES - 1)}`);
    }
  } else {
    ranges.push("");
  }
  slicesAttempted = ranges.filter((range) => range !== "").length;

  /** Reads the printed answer key at the back of the PDF (runs alongside the page slices). */
  async function extractAnswerKey(): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    try {
      // The key sits at the back of the file: send only the last pages, not the whole PDF.
      let keyPart: unknown = pdfPart;
      if (pageCount > 12) {
        const keyFrom = Math.max(1, pageCount - 7);
        const tail = await slicePdf(bytes, keyFrom, pageCount);
        if (tail) keyPart = { inlineData: { mimeType: "application/pdf", data: tail.toString("base64") } };
      }
      const result = await generateJson<{ items?: { question_number?: number; answer?: string }[] }>({
        parts: [keyPart, { text: buildAnswerKeyPrompt(fileName) }],
        schema: ANSWER_KEY_SCHEMA,
        temperature: 0,
        topP: 0.9,
        maxOutputTokens: 16384,
      });
      anySuccess = true;
      const items = Array.isArray(result.data?.items) ? result.data.items : [];
      for (const item of items) {
        const number = Number(item.question_number);
        const answer = (item.answer ?? "").trim();
        if (!Number.isFinite(number) || number < 1 || !answer) continue;
        map.set(number, answer);
      }
      passLog.push({
        pass: "answer key",
        model: result.model,
        finishReason: result.finishReason ?? null,
        returned: map.size,
        promptTokens: result.usage?.promptTokens ?? null,
        outputTokens: result.usage?.outputTokens ?? null,
        thoughtTokens: result.usage?.thoughtTokens ?? null,
      });
    } catch (error) {
      passLog.push({
        pass: "answer key",
        error: error instanceof Error ? error.message : "answer-key reader failed",
      });
    }
    return map;
  }

  const [sliceResults, answerKey] = await Promise.all([
    mapLimit(ranges, pageRange ? 1 : CONCURRENCY, (range) => extractRange(range)),
    extractAnswerKey(),
  ]);
  rawQuestions = sliceResults.flat();

  // Fill answers from the printed key by question number. The key is authoritative: when a
  // slice already had an answer that disagrees, the printed key wins and the question is flagged.
  let answersFromKey = 0;
  let answersOverridden = 0;
  if (answerKey.size) {
    for (const raw of rawQuestions) {
      const number = Number(raw.question_number);
      if (!Number.isFinite(number) || number < 1) continue;
      const printed = answerKey.get(number);
      if (!printed) continue;
      const current = (raw.correct_answer ?? "").trim();
      if (!current) {
        raw.correct_answer = printed;
        answersFromKey += 1;
      } else if (current.toUpperCase() !== printed.toUpperCase()) {
        raw.correct_answer = printed;
        answersOverridden += 1;
      }
    }
  }

  // Second round, one window at a time: windows that were rate-limited during the parallel burst
  // almost always succeed when asked again on their own.
  const windowsToRetry = ranges.filter((_, index) => (sliceResults[index] ?? []).length === 0);
  if (windowsToRetry.length) {
    for (const range of windowsToRetry) {
      if (Date.now() - startedAt > DEADLINE_MS - 25_000) break;
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const recovered = await extractRange(range, 2);
      if (recovered.length) rawQuestions.push(...recovered);
    }
  }

  // Last resort: nothing came back from any window — give the whole file one try.
  if (!rawQuestions.length && ranges.length > 1 && Date.now() - startedAt < DEADLINE_MS - 45_000) {
    rawQuestions = await extractRange("");
  }

  if (!anySuccess && firstError) {
    const message = firstError instanceof Error ? firstError.message : "Gemini extraction failed.";
    const status =
      firstError instanceof GeminiBusyError
        ? 503
        : /api key|permission|unauthor|GEMINI_API_KEY/i.test(message)
          ? 401
          : 502;
    return NextResponse.json({ error: message, retryable: status === 503, diagnostics: { passes: passLog } }, { status });
  }

  const fallbackSession: Session = sessionHint.toLowerCase().includes("2") ? "Session 2" : "Session 1";
  const fallbackYear = Number(yearHint) || new Date().getFullYear() - 1;
  const warnings: string[] = [];
  if (finishReason && finishReason !== "STOP") {
    warnings.push(`Gemini stopped early (${finishReason}); the PDF may be too large for one pass. Split it and re-run.`);
  }

  const questions: ExtractedQuestion[] = [];
  const seen = new Set<string>();
  const rejected = { noStatement: 0, unknownSubject: 0, badOptions: 0, duplicate: 0 };

  for (const raw of rawQuestions) {
    const statement = cleanText(raw.statement_latex);
    if (!statement || statement.length < 5) {
      rejected.noStatement += 1;
      continue;
    }

    const subject = resolveSubject(raw.subject, subjectInput);
    if (!subject) {
      rejected.unknownSubject += 1;
      continue;
    }

    const yearNumber = Number(raw.year);
    const yearDetected = Number.isFinite(yearNumber) && yearNumber >= 2002 && yearNumber <= 2100;
    const year = yearDetected ? yearNumber : fallbackYear;
    const session = normalizeSession(raw.session, fallbackSession);
    const type = normalizeType(raw);
    const options: Record<string, string> = {};
    if (type === "MCQ") {
      for (const key of ["A", "B", "C", "D"] as const) {
        const value = cleanText(raw.options?.[key]);
        if (value) options[key] = value;
      }
      if (Object.keys(options).length < 2) rejected.badOptions += 1;
    }

    let resolvedChapter: string = "";
    if (mode === "chapter" && !detectChapters) {
      resolvedChapter = canonicalChapter(subject, chapter) ?? "";
    }
    if (!resolvedChapter) {
      resolvedChapter = (raw.chapter ? canonicalChapter(subject, raw.chapter) : null) ?? "";
    }

    const id = makeId(subject, year, session, statement);
    if (seen.has(id)) {
      rejected.duplicate += 1;
      continue;
    }
    seen.add(id);

    const requiresDiagram = Boolean(raw.requires_diagram);
    const answer = cleanText(raw.correct_answer);
    const solution = cleanText(raw.solution_latex);

    const reviewFlags: string[] = [];
    if (!yearDetected) reviewFlags.push("year not printed — set it from the PDF");
    if (!resolvedChapter) reviewFlags.push("chapter not recognised — pick the official chapter");
    if (!answer) reviewFlags.push("no answer in the PDF");
    if (type === "MCQ" && Object.keys(options).length < 4) {
      reviewFlags.push(
        Object.keys(options).length ? "some options missing — copy them from the PDF" : "options missing — copy them from the PDF",
      );
    }
    if (/[,;:]\s*$|[a-z]\s*$/.test(statement) && !/[?.]$/.test(statement)) {
      reviewFlags.push("statement may be cut off — check it against the PDF");
    }
    if (requiresDiagram) reviewFlags.push("diagram must be cropped");
    if (!solution) reviewFlags.push("no printed solution");

    questions.push({
      id,
      year,
      session,
      exam_date: cleanText(raw.exam_date) || examDateHint,
      shift: cleanText(raw.shift) || shiftHint,
      subject,
      chapter: resolvedChapter,
      concept: cleanText(raw.concept).slice(0, 120),
      concept_cluster: cleanText(raw.concept_cluster).slice(0, 80),
      type,
      difficulty: normalizeDifficulty(raw.difficulty),
      statement_latex: statement,
      options_json: options,
      correct_answer: answer,
      solution_latex: solution,
      solution_status: solution ? "official" : "none",
      diagram_urls: [],
      diagram_status: requiresDiagram ? "missing_original" : "none",
      source_ref: [
        `JEE Main ${year} ${session}`,
        cleanText(raw.exam_date) || examDateHint,
        cleanText(raw.shift) || shiftHint,
        `p.${raw.page_number ?? "?"}`,
        file.name,
      ]
        .filter(Boolean)
        .join(" · "),
      requires_diagram: requiresDiagram,
      diagram_description: cleanText(raw.diagram_description),
      page_number: Number(raw.page_number) || 0,
      question_number: Number(raw.question_number) || 0,
      review_flags: reviewFlags,
    });
  }

  if (answersOverridden) {
    warnings.push(
      `${answersOverridden} question(s) had an answer that disagreed with the printed key — the key was kept. Check them before publishing.`,
    );
  }
  if (questions.length && answersFromKey) {
    warnings.push(`${answersFromKey} answer(s) were filled from the printed answer key at the end of the PDF.`);
  }

  const missingAnswers = questions.filter((q) => !q.correct_answer).length;
  if (missingAnswers) {
    warnings.push(`${missingAnswers} question(s) had no printed answer in the PDF — fill them from the answer key before publishing.`);
  }
  const unknownYear = questions.filter((q) => q.review_flags.includes("year not printed — set it from the PDF")).length;
  if (unknownYear) {
    warnings.push(`${unknownYear} question(s) had no printed year. Each draft shows its own year — correct any that Gemini guessed.`);
  }
  const unclassified = questions.filter((q) => !q.chapter).length;
  if (unclassified) {
    warnings.push(`${unclassified} question(s) could not be mapped to an official chapter — pick the chapter in the review list.`);
  }
  const noSolution = questions.filter((q) => !q.solution_latex).length;
  if (noSolution) {
    warnings.push(
      `${noSolution} question(s) have no printed solution. Use “Generate AI solutions” to write and verify them against the answer key.`,
    );
  }
  if (mode === "combined" && questions.length) {
    const years = Array.from(new Set(questions.map((q) => q.year))).sort();
    warnings.push(`Combined mode: ${questions.length} questions spanning ${years[0]}–${years[years.length - 1]} (${years.length} distinct years).`);
  }

  const rangeYield = new Map<string, number>();
  for (const entry of passLog) {
    const label = typeof entry.pass === "string" ? entry.pass : "";
    if (!label.startsWith("pages ")) continue;
    const range = label.replace("pages ", "").replace(" (retry)", "");
    const returned = typeof entry.returned === "number" ? entry.returned : 0;
    rangeYield.set(range, Math.max(rangeYield.get(range) ?? 0, returned));
  }
  const emptyRanges = [...rangeYield.entries()].filter(([, count]) => count === 0).map(([range]) => range);
  if (questions.length && emptyRanges.length) {
    warnings.push(
      `Page${emptyRanges.length === 1 ? "" : "s"} ${emptyRanges.join(", ")} came back empty. Put that range in the Pages box and run it again — it is the fastest way to fill the gap.`,
    );
  }

  let emptyReason: string | null = null;
  if (!questions.length) {
    if (!rawQuestions.length) {
      if (pdf.encrypted) {
        emptyReason = "This PDF is encrypted/password-protected, so its pages cannot be read. Save a copy without protection and upload that.";
      } else if (!pdf.hasTextLayer) {
        emptyReason = `Gemini read the file${slicesAttempted ? ` and ${slicesAttempted} page slice(s)` : " twice"} and returned no questions. The PDF looks like a scan (no text layer, only images) — an OCR'd/searchable copy of the PDF usually fixes this.`;
      } else {
        emptyReason = `Gemini read the file${slicesAttempted ? ` and ${slicesAttempted} page slice(s)` : " twice"} and returned no questions. Use the Pages box (e.g. 1-10) to target the pages that actually hold the questions.`;
      }
    } else {
      emptyReason = `Gemini returned ${rawQuestions.length} question(s) but none survived validation (${rejected.noStatement} without text, ${rejected.badOptions} with unusable options). Re-run with the page-range box set to the pages that hold the questions.`;
    }
    warnings.push(emptyReason);
  }

  return NextResponse.json({
    questions,
    model,
    count: questions.length,
    warnings,
    fileName: file.name,
    mode,
    diagnostics: {
      model,
      passes: passLog,
      kept: questions.length,
      returnedByModel: rawQuestions.length,
      rejected,
      pdfBytes: bytes.length,
      approxPages: pdf.pages,
      hasTextLayer: pdf.hasTextLayer,
      encrypted: pdf.encrypted,
      pageRange: pageRange || null,
      slicesAttempted,
      answerKeyEntries: answerKey.size,
      answersFromKey,
      finishReason: finishReason ?? null,
      emptyReason,
    },
  });
}
