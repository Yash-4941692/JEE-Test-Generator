"use client";

import { useRef, useState } from "react";
import { extractPdf, publishQuestions, uploadDiagram } from "@/lib/api-client";
import type { ExtractedQuestion } from "@/lib/admin-types";
import { SYLLABUS, SUBJECT_SHORT } from "@/lib/syllabus";
import type { Difficulty, Session, Subject } from "@/lib/types";
import { cn, slugify } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { Notice, SectionHeader, Spinner, Toggle } from "@/components/ui";
import { PdfCanvas } from "./pdf-canvas";

const CURRENT_YEAR = new Date().getFullYear();

export function ExtractWorkspace({ onPublished }: { onPublished: () => void }) {
  const [subject, setSubject] = useState<Subject>("Physics");
  const [chapter, setChapter] = useState(SYLLABUS.Physics[0].name);
  const [year, setYear] = useState(String(CURRENT_YEAR - 1));
  const [session, setSession] = useState<Session>("Session 1");
  const [shift, setShift] = useState("");
  const [examDate, setExamDate] = useState("");
  const [detectChapters, setDetectChapters] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [page, setPage] = useState(1);
  const [drafts, setDrafts] = useState<ExtractedQuestion[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [cropTarget, setCropTarget] = useState<string | null>(null);
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);

  const [extracting, setExtracting] = useState(false);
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
    if (!file) {
      setError("Choose a chapter PDF first.");
      return;
    }
    setExtracting(true);
    setToast(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("subject", subject);
      form.append("chapter", chapter);
      form.append("year", year);
      form.append("session", session);
      form.append("shift", shift);
      form.append("examDate", examDate);
      form.append("detectChapters", String(detectChapters));

      const result = await extractPdf(form);
      setDrafts((prev) => {
        const existing = new Set(prev.map((d) => d.id));
        return [...prev, ...result.questions.filter((q) => !existing.has(q.id))];
      });
      setWarnings(result.warnings ?? []);
      setToast(
        result.count
          ? `Extracted ${result.count} questions with ${result.model}. Review, crop diagrams, then publish.`
          : "No questions were detected in this PDF.",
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

  const missingDiagramCount = drafts.filter(
    (d) => d.requires_diagram && d.diagram_urls.length === 0,
  ).length;

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <SectionHeader
          title="1 · Upload a chapter PDF"
          subtitle="The PDF is sent to Gemini on the server only — your API key never reaches the browser."
        />

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label">Subject</label>
            <select className="select" value={subject} onChange={(e) => changeSubject(e.target.value as Subject)}>
              {(["Physics", "Chemistry", "Mathematics"] as Subject[]).map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="label">Official chapter</label>
            <select className="select" value={chapter} onChange={(e) => setChapter(e.target.value)}>
              {SYLLABUS[subject].map((c) => (
                <option key={c.name} value={c.name}>{c.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <div>
            <label className="label">Year</label>
            <input className="input" type="number" min={2002} max={2100} value={year} onChange={(e) => setYear(e.target.value)} />
          </div>
          <div>
            <label className="label">Session</label>
            <select className="select" value={session} onChange={(e) => setSession(e.target.value as Session)}>
              <option value="Session 1">Session 1</option>
              <option value="Session 2">Session 2</option>
            </select>
          </div>
          <div>
            <label className="label">Shift (optional)</label>
            <input className="input" placeholder="Shift 1" value={shift} onChange={(e) => setShift(e.target.value)} />
          </div>
          <div>
            <label className="label">Exam date (optional)</label>
            <input className="input" placeholder="27 Jan 2024" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs">
            <Toggle checked={detectChapters} onChange={setDetectChapters} size="sm" label="Detect chapters" />
            Use Gemini&apos;s detected chapter when it matches an official NTA chapter
          </label>
        </div>

        <div className="mt-4">
          <label
            className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors hover:bg-[var(--surface-2)]"
            style={{ borderColor: "var(--border-strong)" }}
          >
            <Icon name="upload" size={22} className="opacity-60" />
            <span className="text-sm font-medium">
              {file ? file.name : "Click to choose a chapter PYQ PDF"}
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
              <button className="btn btn-primary btn-sm" onClick={publish} disabled={publishing || !drafts.length}>
                {publishing ? <Spinner size={14} /> : <Icon name="database" size={14} />}
                Publish to database
              </button>
            </div>

            {missingDiagramCount > 0 && (
              <div className="mb-3">
                <Notice tone="warn" icon="alert">
                  {missingDiagramCount} question(s) need a figure. Crop the original from the PDF — missing
                  figures are flagged as <code>missing_original</code>, never redrawn.
                </Notice>
              </div>
            )}

            {drafts.length === 0 ? (
              <p className="py-10 text-center text-sm muted">
                No draft questions yet. Upload a PDF and run extraction.
              </p>
            ) : (
              <div className="max-h-[70vh] space-y-2 overflow-y-auto pr-1 scrollbar-thin">
                {drafts.map((draft, index) => {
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
                            {needsAnswer && <span className="badge badge-danger">answer missing</span>}
                            {needsDiagram && <span className="badge badge-warn">diagram needed</span>}
                            {draft.diagram_urls.length > 0 && <span className="badge badge-success">diagram attached</span>}
                          </p>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed soft">
                            {draft.statement_latex.replace(/\$|\\/g, (m) => (m === "\\" ? "" : "$")).slice(0, 180)}
                          </p>
                          <p className="mt-0.5 text-[10px] muted">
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
                        <DraftEditor draft={draft} onChange={(patch) => updateDraft(draft.id, patch)} />
                      )}
                    </div>
                  );
                })}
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
}: {
  draft: ExtractedQuestion;
  onChange: (patch: Partial<ExtractedQuestion>) => void;
}) {
  return (
    <div className="mt-3 space-y-2.5 border-t pt-3" style={{ borderColor: "var(--border)" }}>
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
        <label className="label">Official solution (leave blank if the PDF has none)</label>
        <textarea
          className="textarea font-mono text-[11px]"
          rows={4}
          value={draft.solution_latex}
          onChange={(e) => onChange({ solution_latex: e.target.value })}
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
