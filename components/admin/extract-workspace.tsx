"use client";

import { useRef, useState } from "react";
import { extractPdf, generateSolutions, polishQuestions, publishQuestions, uploadDiagram } from "@/lib/api-client";
import type { ExtractedQuestion, ExtractionDiagnostics } from "@/lib/admin-types";
import { SYLLABUS, SUBJECT_SHORT } from "@/lib/syllabus";
import { SOLUTION_STATUS_LABEL, type Difficulty, type Session, type SolutionStatus, type Subject } from "@/lib/types";
import { cn, slugify } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { Notice, SectionHeader, Spinner, Toggle } from "@/components/ui";
import { PdfCanvas } from "./pdf-canvas";

export function ExtractWorkspace({ onPublished }: { onPublished: () => void }) {
  // A chapter PDF that spans many years: you pick the subject + chapter, Gemini reads each
  // question's own year/date/shift from the file. No year is ever chosen up front.
  const [subject, setSubject] = useState<Subject>("Physics");
  const [chapter, setChapter] = useState(SYLLABUS.Physics[0].name);
  // Advanced: one PDF that mixes chapters (optionally subjects) — tag each question instead.
  const [multiChapter, setMultiChapter] = useState(false);
  const [autoSubject, setAutoSubject] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  // Optional "1-15" slice: the escape hatch for very large or awkward PDFs.
  const [pageRange, setPageRange] = useState("");
  const [diagnostics, setDiagnostics] = useState<ExtractionDiagnostics | null>(null);
  const [page, setPage] = useState(1);
  const [drafts, setDrafts] = useState<ExtractedQuestion[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  // A 280-question extraction must not try to lay out 280 KaTeX rows at once.
  const [visibleCount, setVisibleCount] = useState(60);
  const [cropTarget, setCropTarget] = useState<string | null>(null);
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);

  const [extracting, setExtracting] = useState(false);
  const [solving, setSolving] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [polishProgress, setPolishProgress] = useState<string | null>(null);
  const [solveProgress, setSolveProgress] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [publishing, setPublishing] = useState(false);
  const [publishMessage, setPublishMessage] = useState<string | null>(null);

  const viewerRef = useRef<HTMLDivElement>(null);

  function changeSubject(next: Subject) {
    setSubject(next);
    if (!SYLLABUS[next].some((c) => c.name === chapter)) setChapter(SYLLABUS[next][0].name);
  }

  function updateDraft(id: string, patch: Partial<ExtractedQuestion>) {
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  }

  async function runExtraction() {
    setError(null);
    setWarnings([]);
    setPublishMessage(null);
    setDiagnostics(null);
    if (!file) {
      setError("Choose a chapter PDF first.");
      return;
    }
    setExtracting(true);
    setToast(null);
    try {
      const form = new FormData();
      const mixed = multiChapter && autoSubject;
      form.append("file", file);
      form.append("mode", multiChapter ? "combined" : "chapter");
      form.append("subject", mixed ? "Auto" : subject);
      form.append("detectChapters", String(multiChapter));
      form.append("chapter", chapter);
      if (pageRange.trim()) form.append("pages", pageRange.trim());

      const result = await extractPdf(form);
      setDiagnostics(result.diagnostics ?? null);
      setDrafts((prev) => {
        const existing = new Set(prev.map((d) => d.id));
        return [...prev, ...result.questions.filter((q) => !existing.has(q.id))];
      });
      setWarnings(result.warnings ?? []);
      setToast(
        result.count
          ? `Extracted ${result.count} questions with ${result.model}. Review, crop diagrams, then publish.`
          : result.diagnostics?.emptyReason ?? "No questions were detected in this PDF. Open the extraction report below for details.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Extraction failed.");
    } finally {
      setExtracting(false);
    }
  }

  async function handleCropped(blob: Blob) {
    if (!cropTarget) {
      setError("Choose which question should receive the crop first (click “Crop diagram” on that question).");
      return;
    }
    const draft = drafts.find((d) => d.id === cropTarget);
    if (!draft) return;
    setUploadingFor(cropTarget);
    setError(null);
    try {
      const path = `${subject}/${slugify(chapter)}/${draft.id}-${Date.now()}.webp`;
      const url = await uploadDiagram(blob, path);
      updateDraft(draft.id, {
        diagram_urls: [...draft.diagram_urls, url],
        diagram_status: "attached",
      });
      setToast(`Original diagram attached to ${draft.id}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploadingFor(null);
    }
  }

  async function publish() {
    setError(null);
    setPublishMessage(null);
    const included = drafts;
    const invalid = included.filter((d) => !d.correct_answer.trim());
    if (invalid.length) {
      setError(
        `${invalid.length} question(s) have no official answer. Fill them in from the PDF's answer key — answers are never guessed.`,
      );
      setExpanded(invalid[0].id);
      return;
    }
    const missingOptions = included.filter((d) => d.type === "MCQ" && Object.keys(d.options_json).length < 2);
    if (missingOptions.length) {
      setError(
        `${missingOptions.length} MCQ(s) still have missing options. Open them and copy the four options from the PDF — a paper cannot ask a question without its choices.`,
      );
      setExpanded(missingOptions[0].id);
      return;
    }
    const missingChapter = included.filter((d) => !d.chapter);
    if (missingChapter.length) {
      setError(`${missingChapter.length} question(s) still need an official chapter. Open them and pick one.`);
      setExpanded(missingChapter[0].id);
      return;
    }
    if (!included.length) return;

    setPublishing(true);
    try {
      const { result, viaFallback } = await publishQuestions(
        included.map((d) => ({
          id: d.id,
          year: d.year,
          session: d.session,
          exam_date: d.exam_date,
          shift: d.shift,
          subject: d.subject,
          chapter: d.chapter,
          concept: d.concept,
          concept_cluster: d.concept_cluster,
          type: d.type,
          difficulty: d.difficulty,
          statement_latex: d.statement_latex,
          options_json: d.options_json,
          correct_answer: d.correct_answer,
          solution_latex: d.solution_latex,
          solution_status: d.solution_status ?? (d.solution_latex.trim() ? "official" : "none"),
          diagram_urls: d.diagram_urls,
          diagram_status: d.diagram_status,
          source_ref: d.source_ref,
        })),
      );
      setPublishMessage(
        `Published ${result.total} questions — ${result.inserted} new, ${result.updated} updated. Chapters unlock automatically.` +
          (viaFallback ? " (Saved directly from the browser; RLS admin policy enforced.)" : ""),
      );
      setDrafts([]);
      setCropTarget(null);
      onPublished();
    } catch (e) {
      const err = e as Error & { errors?: { index: number; message: string }[] };
      setError(
        err.errors?.length
          ? `${err.message} ${err.errors.slice(0, 3).map((x) => `#${x.index + 1}: ${x.message}`).join(" · ")}`
          : err.message,
      );
    } finally {
      setPublishing(false);
    }
  }

  /**
   * Writes an AI solution for every draft that has an answer key, then verifies the
   * solution's final answer against that key. Runs in chunks of 10 (server limit) so
   * progress is visible and one bad batch cannot sink the whole run.
   */
  async function runSolutions(onlyIds?: string[]) {
    setError(null);
    setToast(null);
    const targets = drafts.filter(
      (d) =>
        d.correct_answer.trim() &&
        d.statement_latex.trim() &&
        (onlyIds ? onlyIds.includes(d.id) : !d.solution_latex.trim() || d.solution_status === "none"),
    );
    if (!targets.length) {
      setToast("Every question with an answer key already has a solution.");
      return;
    }
    setSolving(true);
    setSolveProgress(`0 / ${targets.length}`);
    const CHUNK = 10;
    let verified = 0;
    let mismatches = 0;
    let unverified = 0;
    try {
      for (let i = 0; i < targets.length; i += CHUNK) {
        const chunk = targets.slice(i, i + CHUNK);
        const { results } = await generateSolutions(
          chunk.map((d) => ({
            id: d.id,
            subject: d.subject,
            chapter: d.chapter,
            type: d.type,
            statement_latex: d.statement_latex,
            options_json: d.options_json,
            correct_answer: d.correct_answer,
          })),
        );
        for (const r of results) {
          if (r.status === "ai_verified") verified += 1;
          else if (r.status === "ai_mismatch") mismatches += 1;
          else unverified += 1;
          updateDraft(r.id, {
            solution_latex: r.solution_latex || drafts.find((d) => d.id === r.id)?.solution_latex || "",
            solution_status: r.status,
          });
        }
        setSolveProgress(`${Math.min(i + CHUNK, targets.length)} / ${targets.length}`);
      }
      setToast(
        `AI solutions written — ${verified} verified against the answer key` +
          (mismatches ? `, ${mismatches} disagree with the key` : "") +
          (unverified ? `, ${unverified} could not be verified automatically` : "") +
          ". Review the flagged ones before publishing.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Solution generation failed.");
    } finally {
      setSolving(false);
      setSolveProgress(null);
    }
  }

  /**
   * Formatting agent: repairs LaTeX/spacing on every draft. The server swaps in a rewrite only
   * when every digit of the question survives, so this cannot change what a question asks.
   */
  async function runPolish() {
    setError(null);
    setToast(null);
    if (!drafts.length) return;
    setPolishing(true);
    setPolishProgress(`0 / ${drafts.length}`);
    const CHUNK = 12;
    let changed = 0;
    let kept = 0;
    try {
      for (let i = 0; i < drafts.length; i += CHUNK) {
        const batch = drafts.slice(i, i + CHUNK);
        const result = await polishQuestions(
          batch.map((d) => ({
            id: d.id,
            type: d.type,
            statement_latex: d.statement_latex,
            options_json: d.options_json,
            correct_answer: d.correct_answer,
          })),
        );
        for (const item of result.items) {
          if (item.changed) changed += 1;
          else if (item.notes) kept += 1;
          updateDraft(item.id, {
            statement_latex: item.statement_latex,
            options_json: item.options_json,
          });
        }
        setPolishProgress(`${Math.min(i + CHUNK, drafts.length)} / ${drafts.length}`);
      }
      setToast(
        `Formatting pass done — ${changed} question(s) tidied` +
          (kept ? `, ${kept} left exactly as extracted (a change would have altered a number)` : "") +
          ". Nothing else was touched.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Formatting failed.");
    } finally {
      setPolishing(false);
      setPolishProgress(null);
    }
  }

  const missingDiagramCount = drafts.filter(
    (d) => d.requires_diagram && d.diagram_urls.length === 0,
  ).length;
  const needSolution = drafts.filter(
    (d) => d.correct_answer.trim() && (!d.solution_latex.trim() || d.solution_status === "none"),
  ).length;
  const solutionMismatches = drafts.filter((d) => d.solution_status === "ai_mismatch");
  const chapterMissing = drafts.filter((d) => !d.chapter);

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <SectionHeader
          title="1 · Upload a PYQ PDF"
          subtitle="The PDF is sent to Gemini on the server only — your API key never reaches the browser."
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Subject</label>
            <select
              className="select"
              value={multiChapter && autoSubject ? "Auto" : subject}
              onChange={(e) => {
                if (e.target.value === "Auto") {
                  setAutoSubject(true);
                  return;
                }
                setAutoSubject(false);
                changeSubject(e.target.value as Subject);
              }}
            >
              {(["Physics", "Chemistry", "Mathematics"] as Subject[]).map((subj) => (
                <option key={subj} value={subj}>{subj}</option>
              ))}
              {multiChapter && <option value="Auto">Auto-detect per question (mixed subjects)</option>}
            </select>
          </div>
          <div>
            <label className="label">Official chapter</label>
            <select
              className="select"
              value={chapter}
              onChange={(e) => setChapter(e.target.value)}
              disabled={multiChapter && autoSubject}
            >
              {SYLLABUS[subject].map((c) => (
                <option key={c.name} value={c.name}>{c.name}</option>
              ))}
            </select>
            <p className="mt-1 text-[11px] muted">
              {multiChapter
                ? "Each question is tagged with the closest official chapter and you can correct it in review."
                : "Every question in the PDF belongs to this chapter."}
            </p>
          </div>
        </div>

        <div className="mt-3">
          <Notice tone="info" icon="calendar" title="No year to choose">
            The PDF can hold any number of years — Gemini reads the year, date and shift printed beside each
            question and keeps them as hidden metadata. Question papers never show them.
          </Notice>
        </div>

        {drafts.length === 0 && (
          <div className="mt-3">
            <label className="flex items-center gap-2 text-xs">
              <Toggle checked={multiChapter} onChange={setMultiChapter} size="sm" label="PDF covers many chapters" />
              This PDF mixes chapters — tag every question automatically
            </label>
          </div>
        )}

        <div className="mt-4">
          <label
            className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors hover:bg-[var(--surface-2)]"
            style={{ borderColor: "var(--border-strong)" }}
          >
            <Icon name="upload" size={22} className="opacity-60" />
            <span className="text-sm font-medium">
              {file ? file.name : multiChapter ? "Click to choose the mixed-chapter PYQ PDF" : "Click to choose the chapter PYQ PDF"}
            </span>
            <span className="text-[11px] muted">
              {file ? `${(file.size / 1024 / 1024).toFixed(1)} MB · page preview enabled` : "PDF up to 20 MB"}
            </span>
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => {
                const next = e.target.files?.[0] ?? null;
                setFile(next);
                setPublishMessage(null);
                setError(null);
              }}
            />
          </label>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,200px)_1fr] sm:items-end">
          <div>
            <label className="label" htmlFor="page-range">Pages (optional)</label>
            <input
              id="page-range"
              className="input"
              placeholder="All pages"
              value={pageRange}
              inputMode="numeric"
              onChange={(e) => setPageRange(e.target.value)}
            />
          </div>
          <p className="text-[11px] muted sm:pb-2">
            Leave empty to read the whole PDF. If a big PDF fails or Gemini stops early, extract it in slices —
            e.g. <code>1-15</code>, then <code>16-30</code> — and the drafts are added to the list below.
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button className="btn btn-primary" onClick={runExtraction} disabled={extracting || !file}>
            {extracting ? <Spinner size={15} /> : <Icon name="sparkles" size={15} />}
            {extracting ? "Extracting with Gemini…" : "Extract questions"}
          </button>
          {extracting && (
            <span className="text-xs muted">Large chapters can take a minute. Keep this tab open.</span>
          )}
          {file && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFile(null);
                setDrafts([]);
                setWarnings([]);
              }}
            >
              Clear PDF
            </button>
          )}
        </div>

        {error && <div className="mt-3"><Notice tone="danger" icon="alert" title="Action failed">{error}</Notice></div>}
        {toast && <div className="mt-3"><Notice tone="success" icon="check">{toast}</Notice></div>}
        {warnings.map((w) => (
          <div key={w} className="mt-2"><Notice tone="warn" icon="info">{w}</Notice></div>
        ))}
        {diagnostics && (
          <details
            className="mt-2 rounded-xl border p-3 text-[11px]"
            style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}
            open={diagnostics.kept === 0}
          >
            <summary className="cursor-pointer text-xs font-semibold">
              Extraction report — {diagnostics.kept} kept from {diagnostics.returnedByModel} returned by the model
            </summary>
            <ul className="mt-2 space-y-1 muted">
              <li>
                PDF: {(diagnostics.pdfBytes / 1024 / 1024).toFixed(2)} MB ·{" "}
                {diagnostics.approxPages ? `~${diagnostics.approxPages} pages` : "page count unknown"} ·{" "}
                {diagnostics.hasTextLayer ? "has a text layer" : "no text layer (looks like a scan)"}
                {diagnostics.encrypted ? " · encrypted" : ""}
              </li>
              {diagnostics.passes.map((p, i) => (
                <li key={`${p.pass}-${i}`}>
                  Pass {i + 1} ({p.pass ?? "retry"}): {p.error ? `failed — ${p.error}` : `${p.model} returned ${p.returned ?? 0}`}
                  {p.finishReason ? ` · finishReason ${p.finishReason}` : ""}
                  {p.promptTokens != null ? ` · ${p.promptTokens} in / ${p.outputTokens ?? 0} out / ${p.thoughtTokens ?? 0} thinking tokens` : ""}
                </li>
              ))}
              <li>
                Dropped while cleaning: {diagnostics.rejected.noStatement} empty, {diagnostics.rejected.badOptions} bad
                options, {diagnostics.rejected.unknownSubject} unknown subject, {diagnostics.rejected.duplicate} duplicates
              </li>
              {diagnostics.pageRange && <li>Page range requested: {diagnostics.pageRange}</li>}
              {diagnostics.answerKeyEntries != null && (
                <li>
                  Answer key: {diagnostics.answerKeyEntries} printed answer(s) read
                  {diagnostics.answersFromKey ? ` · ${diagnostics.answersFromKey} question(s) filled from it` : ""}
                </li>
              )}
              {!diagnostics.pageRange && Boolean(diagnostics.slicesAttempted) && (
                <li>
                  The whole file came back empty, so the server also walked it in {diagnostics.slicesAttempted} page
                  slice(s) — see the pass list above for each slice.
                </li>
              )}
            </ul>
            <p className="mt-2">
              Paste this report if you need help: it says exactly what Gemini saw and why nothing came back.
            </p>
          </details>
        )}
        {publishMessage && <div className="mt-3"><Notice tone="success" icon="check">{publishMessage}</Notice></div>}
      </section>

      {file && (
        <div className="grid gap-4 lg:grid-cols-5">
          <section ref={viewerRef} className="card p-4 lg:col-span-2">
            <SectionHeader title="2 · Diagram cropper" subtitle="Drag a box around the original figure." />
            <div
              className="mb-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
              style={{
                borderColor: cropTarget ? "var(--primary)" : "var(--border)",
                backgroundColor: cropTarget ? "var(--primary-soft)" : "var(--surface-2)",
              }}
            >
              {cropTarget ? (
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    Attaching crop to <strong>{cropTarget}</strong>
                  </span>
                  <button className="link" onClick={() => setCropTarget(null)}>cancel</button>
                </span>
              ) : (
                <span className="muted">Select “Crop diagram” on a question below to attach a crop.</span>
              )}
            </div>

            <PdfCanvas
              file={file}
              page={page}
              onPageChange={setPage}
              onCropped={handleCropped}
              busy={uploadingFor !== null}
            />

            {cropTarget && (() => {
              const draft = drafts.find((d) => d.id === cropTarget);
              if (!draft?.diagram_urls.length) return null;
              return (
                <div className="mt-3">
                  <p className="text-[11px] font-semibold">Attached diagrams</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {draft.diagram_urls.map((url) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={url} src={url} alt="Cropped diagram" className="h-20 rounded border bg-white object-contain p-0.5" />
                    ))}
                  </div>
                </div>
              );
            })()}
          </section>

          <section className="card p-4 lg:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionHeader
                title={`3 · Review ${drafts.length} extracted question${drafts.length === 1 ? "" : "s"}`}
                subtitle="Edit anything Gemini misread before publishing."
              />
              <div className="flex flex-wrap gap-2">
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => void runSolutions()}
                  disabled={solving || extracting || !needSolution}
                  title="Write a solution for each question and check its final answer against the printed key"
                >
                  {solving ? <Spinner size={14} /> : <Icon name="sparkles" size={14} />}
                  {solving ? `Solving ${solveProgress}…` : `AI solutions (${needSolution})`}
                </button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => void runPolish()}
                  disabled={polishing || solving || drafts.length === 0}
                  title="Repair LaTeX, spacing and OCR artefacts without changing any content"
                >
                  {polishing ? <Spinner size={13} /> : <Icon name="sparkles" size={13} />}
                  {polishing ? `Formatting ${polishProgress}…` : "Fix formatting (AI)"}
                </button>
                <button className="btn btn-primary btn-sm" onClick={publish} disabled={publishing || !drafts.length}>
                  {publishing ? <Spinner size={14} /> : <Icon name="database" size={14} />}
                  Publish to database
                </button>
              </div>
            </div>

            {chapterMissing.length > 0 && (
              <div className="mb-3">
                <Notice tone="danger" icon="alert">
                  {chapterMissing.length} question(s) could not be mapped to an official NTA chapter. Open each one
                  and pick its chapter — publishing is blocked until every chapter is valid.
                </Notice>
              </div>
            )}

            {missingDiagramCount > 0 && (
              <div className="mb-3">
                <Notice tone="warn" icon="alert">
                  {missingDiagramCount} question(s) need a figure. Crop the original from the PDF — missing
                  figures are flagged as <code>missing_original</code>, never redrawn.
                </Notice>
              </div>
            )}

            {solutionMismatches.length > 0 && (
              <div className="mb-3">
                <Notice tone="warn" icon="alert">
                  {solutionMismatches.length} AI solution(s) end at a different answer than the printed key. Either the
                  key or the AI is wrong — open the question, read the solution, then fix the answer key or regenerate.
                </Notice>
              </div>
            )}

            {drafts.length === 0 ? (
              <p className="py-10 text-center text-sm muted">
                No draft questions yet. Upload a PDF and run extraction.
              </p>
            ) : (
              <div className="max-h-[70vh] space-y-2 overflow-y-auto pr-1 scrollbar-thin">
                {drafts.slice(0, visibleCount).map((draft, index) => {
                  const open = expanded === draft.id;
                  const needsAnswer = !draft.correct_answer.trim();
                  const needsDiagram = draft.requires_diagram && draft.diagram_urls.length === 0;
                  return (
                    <div
                      key={draft.id}
                      className="rounded-xl border p-3"
                      style={{
                        borderColor: needsAnswer ? "var(--danger)" : needsDiagram ? "var(--warn)" : "var(--border)",
                        backgroundColor: "var(--surface-2)",
                      }}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="font-bold">Q{index + 1}</span>
                            <span className="font-mono muted">{draft.id}</span>
                            <span className="badge badge-primary">{draft.year} · {draft.session.replace("Session ", "S")}</span>
                            <span className="badge">{draft.type}</span>
                            <span className={cn("badge", draft.difficulty === "Hard" ? "badge-danger" : draft.difficulty === "Easy" ? "badge-success" : "badge-warn")}>
                              {draft.difficulty}
                            </span>
                            <span className={cn("badge", !draft.chapter && "badge-danger")}>
                              {draft.chapter || "chapter?"}
                            </span>
                            {needsAnswer && <span className="badge badge-danger">answer missing</span>}
                            {draft.type === "MCQ" && Object.keys(draft.options_json).length < 2 && (
                              <span className="badge badge-danger">options missing</span>
                            )}
                            {needsDiagram && <span className="badge badge-warn">diagram needed</span>}
                            {draft.diagram_urls.length > 0 && <span className="badge badge-success">diagram attached</span>}
                            {draft.solution_status && draft.solution_status !== "none" && (
                              <span
                                className={cn(
                                  "badge",
                                  draft.solution_status === "ai_mismatch"
                                    ? "badge-danger"
                                    : draft.solution_status === "ai_verified" || draft.solution_status === "official"
                                      ? "badge-success"
                                      : "badge-warn",
                                )}
                              >
                                {SOLUTION_STATUS_LABEL[draft.solution_status]}
                              </span>
                            )}
                          </p>
                          <p className="mt-1 line-clamp-3 text-xs leading-relaxed soft">
                            {draft.statement_latex
                              .replace(/\$|\\/g, (m) => (m === "\\" ? "" : "$"))
                              .slice(0, 320)}
                            {draft.statement_latex.length > 320 ? "…" : ""}
                          </p>
                          <p className="mt-0.5 text-[10px] muted">
                            {draft.question_number ? `Q${draft.question_number} · ` : ""}
                            {draft.chapter} · page {draft.page_number || "?"} · {draft.source_ref}
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              setCropTarget(draft.id);
                              viewerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                            }}
                            title="Crop diagram from the PDF"
                          >
                            <Icon name="crop" size={13} /> Crop
                          </button>
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => setExpanded(open ? null : draft.id)}
                          >
                            <Icon name={open ? "chevronDown" : "edit"} size={13} />
                          </button>
                          <button
                            className="btn btn-ghost btn-sm p-1.5"
                            onClick={() => setDrafts((prev) => prev.filter((d) => d.id !== draft.id))}
                            title="Remove from this batch"
                            style={{ color: "var(--danger)" }}
                          >
                            <Icon name="trash" size={13} />
                          </button>
                        </div>
                      </div>

                      {draft.diagram_urls.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {draft.diagram_urls.map((url) => (
                            <div key={url} className="relative">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={url} alt="" className="h-14 rounded border bg-white object-contain p-0.5" />
                              <button
                                className="absolute -right-1.5 -top-1.5 grid h-4 w-4 place-items-center rounded-full bg-rose-600 text-[9px] text-white"
                                onClick={() =>
                                  updateDraft(draft.id, {
                                    diagram_urls: draft.diagram_urls.filter((u) => u !== url),
                                    diagram_status: draft.diagram_urls.length > 1 ? "attached" : "missing_original",
                                  })
                                }
                                title="Remove diagram"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {open && (
                        <DraftEditor
                          draft={draft}
                          onChange={(patch) => updateDraft(draft.id, patch)}
                          onGenerateSolution={() => void runSolutions([draft.id])}
                          solving={solving}
                        />
                      )}
                    </div>
                  );
                })}
                {drafts.length > visibleCount && (
                  <div className="pt-2 text-center">
                    <button className="btn btn-secondary btn-sm" onClick={() => setVisibleCount((n) => n + 60)}>
                      Show more ({drafts.length - visibleCount} left)
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function DraftEditor({
  draft,
  onChange,
  onGenerateSolution,
  solving,
}: {
  draft: ExtractedQuestion;
  onChange: (patch: Partial<ExtractedQuestion>) => void;
  onGenerateSolution?: () => void;
  solving?: boolean;
}) {
  return (
    <div className="mt-3 space-y-2.5 border-t pt-3" style={{ borderColor: "var(--border)" }}>
      {draft.review_flags?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {draft.review_flags.map((flag) => (
            <span key={flag} className="badge badge-warn">{flag}</span>
          ))}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label">Subject</label>
          <select
            className="select text-xs"
            value={draft.subject}
            onChange={(e) => {
              const next = e.target.value as Subject;
              onChange({
                subject: next,
                chapter: SYLLABUS[next].some((c) => c.name === draft.chapter) ? draft.chapter : "",
              });
            }}
          >
            {(["Physics", "Chemistry", "Mathematics"] as Subject[]).map((subj) => (
              <option key={subj} value={subj}>{subj}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Official chapter</label>
          <select
            className="select text-xs"
            value={draft.chapter}
            onChange={(e) => onChange({ chapter: e.target.value })}
          >
            <option value="">— pick a chapter —</option>
            {SYLLABUS[draft.subject].map((c) => (
              <option key={c.name} value={c.name}>{c.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="label">Statement (LaTeX)</label>
        <textarea
          className="textarea font-mono text-[11px]"
          rows={4}
          value={draft.statement_latex}
          onChange={(e) => onChange({ statement_latex: e.target.value })}
        />
      </div>

      {draft.type === "MCQ" && (
        <div className="grid gap-2 sm:grid-cols-2">
          {(["A", "B", "C", "D"] as const).map((key) => (
            <div key={key}>
              <label className="label">Option {key}</label>
              <input
                className="input font-mono text-[11px]"
                value={draft.options_json?.[key] ?? ""}
                onChange={(e) => onChange({ options_json: { ...draft.options_json, [key]: e.target.value } })}
              />
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="label">Official answer</label>
          <input
            className="input font-mono text-xs"
            value={draft.correct_answer}
            onChange={(e) => onChange({ correct_answer: e.target.value })}
            placeholder={draft.type === "MCQ" ? "A" : "42"}
          />
        </div>
        <div>
          <label className="label">Type</label>
          <select
            className="select text-xs"
            value={draft.type}
            onChange={(e) => onChange({ type: e.target.value as ExtractedQuestion["type"] })}
          >
            <option value="MCQ">MCQ</option>
            <option value="NUMERICAL">Numerical</option>
          </select>
        </div>
        <div>
          <label className="label">Difficulty</label>
          <select
            className="select text-xs"
            value={draft.difficulty}
            onChange={(e) => onChange({ difficulty: e.target.value as Difficulty })}
          >
            <option value="Easy">Easy</option>
            <option value="Moderate">Moderate</option>
            <option value="Hard">Hard</option>
          </select>
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label">
            Solution (LaTeX) ·{" "}
            <span className="font-normal muted">
              {SOLUTION_STATUS_LABEL[(draft.solution_status ?? "none") as SolutionStatus]}
            </span>
          </label>
          {onGenerateSolution && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onGenerateSolution}
              disabled={solving || !draft.correct_answer.trim()}
              title={
                draft.correct_answer.trim()
                  ? "Write this solution and verify it against the answer key"
                  : "Add the official answer first — solutions are verified against it"
              }
            >
              {solving ? <Spinner size={12} /> : <Icon name="sparkles" size={12} />}
              AI write &amp; verify
            </button>
          )}
        </div>
        <textarea
          className="textarea font-mono text-[11px]"
          rows={5}
          value={draft.solution_latex}
          onChange={(e) => onChange({ solution_latex: e.target.value })}
          placeholder="Official solution from the PDF, or generate one and check it against the key."
        />
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label">Concept</label>
          <input className="input text-xs" value={draft.concept} onChange={(e) => onChange({ concept: e.target.value })} />
        </div>
        <div>
          <label className="label">Concept cluster</label>
          <input className="input text-xs" value={draft.concept_cluster} onChange={(e) => onChange({ concept_cluster: e.target.value })} />
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="label">Year</label>
          <input
            className="input text-xs"
            type="number"
            value={draft.year}
            onChange={(e) => onChange({ year: Number(e.target.value) })}
          />
        </div>
        <div>
          <label className="label">Session</label>
          <select
            className="select text-xs"
            value={draft.session}
            onChange={(e) => onChange({ session: e.target.value as Session })}
          >
            <option value="Session 1">Session 1</option>
            <option value="Session 2">Session 2</option>
          </select>
        </div>
        <div>
          <label className="label">Shift</label>
          <input className="input text-xs" value={draft.shift} onChange={(e) => onChange({ shift: e.target.value })} />
        </div>
      </div>

      <p className="text-[10px] muted">
        {SUBJECT_SHORT[draft.subject]} · {draft.chapter} · {draft.source_ref}
      </p>
    </div>
  );
}
