"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { adminSearchQuestions } from "@/lib/data";
import { publishQuestions } from "@/lib/api-client";
import { supabaseBrowser } from "@/lib/supabase/client";
import { SUBJECT_ORDER, canonicalChapter, suggestChapters } from "@/lib/syllabus";
import { readQuestionDifficulty } from "@/lib/question-type";
import type { Difficulty, Question, Subject } from "@/lib/types";
import { Icon } from "@/components/icons";
import { ConfirmModal, Modal, Notice, SectionHeader, Spinner, SubjectDot } from "@/components/ui";
import { QuestionForm, type QuestionFormSeed } from "./question-form";

const PAGE_SIZE = 20;

type ImportPreview =
  | { error: string }
  | {
      count: number;
      mix: { Easy: number; Moderate: number; Hard: number };
      unrecognised: [string, number][];
      total: number;
      flattened: boolean;
      chapters: { name: string; count: number }[];
      renamed: { from: string; to: string }[];
      unknownChapters: { name: string; subject: string; suggestions: string[] }[];
    };

export function ManageQuestions({ onChanged }: { onChanged: () => void }) {
  const [rows, setRows] = useState<Question[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [subject, setSubject] = useState<Subject | "all">("all");
  const [type, setType] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [seed, setSeed] = useState<QuestionFormSeed | undefined>();
  const [deleteTarget, setDeleteTarget] = useState<Question | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [savingDifficulty, setSavingDifficulty] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminSearchQuestions({ search: debounced, subject, type, page, pageSize: PAGE_SIZE });
      setRows(res.rows);
      setTotal(res.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load questions.");
    } finally {
      setLoading(false);
    }
  }, [debounced, subject, type, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(0);
  }, [debounced, subject, type]);

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const { error: delError } = await supabaseBrowser().from("questions").delete().eq("id", deleteTarget.id);
      if (delError) throw new Error(delError.message);
      setToast(`Deleted ${deleteTarget.id}`);
      setDeleteTarget(null);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    } finally {
      setDeleting(false);
    }
  }

  /**
   * Live difficulty read-out for the pasted JSON. The bank can arrive with a
   * `difficulty` the importer cannot interpret ("Easy (1)", `{ "level": "Hard" }`),
   * and silent flattening to Moderate used to be invisible until a student opened
   * a paper. Counting before the write makes it obvious.
   */
  const importPreview = useMemo<ImportPreview | null>(() => {
    const text = importText.trim();
    if (!text) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { error: "Waiting for valid JSON…" as const };
    }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    if (!list.length) return { error: "The array is empty." as const };
    const mix = { Easy: 0, Moderate: 0, Hard: 0 };
    const unrecognised = new Map<string, number>();
    const chapters = new Map<string, number>();
    // A textbook title is accepted as the chapter it means; show that it was read
    // as our name instead of leaving the admin to wonder what got stored.
    const renamed = new Map<string, { from: string; to: string }>();
    const unknownChapters = new Map<string, { name: string; subject: string; suggestions: string[] }>();
    for (const item of list) {
      const record = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const reading = readQuestionDifficulty(record);
      mix[reading.value] += 1;
      if (!reading.recognised) {
        const label = reading.raw || "(missing)";
        unrecognised.set(label, (unrecognised.get(label) ?? 0) + 1);
      }
      // Chapter check: an unknown name is the other way an import fails, and the
      // closest matches are far quicker to read here than in the error toast.
      const rawChapter = String(record.chapter ?? "").trim();
      const subject = String(record.subject ?? "");
      if (!rawChapter) continue;
      if (SUBJECT_ORDER.includes(subject as Subject)) {
        const canonical = canonicalChapter(subject as Subject, rawChapter);
        if (canonical) {
          chapters.set(canonical, (chapters.get(canonical) ?? 0) + 1);
          if (canonical.toLowerCase() !== rawChapter.toLowerCase()) {
            renamed.set(`${canonical}::${rawChapter.toLowerCase()}`, { from: rawChapter, to: canonical });
          }
          continue;
        }
        const key = `${subject}::${rawChapter.toLowerCase()}`;
        if (!unknownChapters.has(key)) {
          unknownChapters.set(key, {
            name: rawChapter,
            subject,
            suggestions: suggestChapters(subject as Subject, rawChapter),
          });
        }
      }
    }
    return {
      count: list.length,
      mix,
      unrecognised: [...unrecognised.entries()].slice(0, 4),
      total: unrecognised.size,
      flattened: list.length > 1 && mix.Easy === 0 && mix.Hard === 0,
      renamed: [...renamed.values()].slice(0, 4),
      chapters: [...chapters.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([name, count]) => ({ name, count })),
      unknownChapters: [...unknownChapters.values()].slice(0, 4),
    };
  }, [importText]);

  async function handleImport() {
    setImportMessage(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(importText);
    } catch {
      setImportMessage("Invalid JSON — expected an array of objects.");
      return;
    }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    setImporting(true);
    try {
      const { result } = await publishQuestions(list as Record<string, unknown>[]);
      const mix = result.difficultyMix;
      const missed = result.unrecognisedDifficulties ?? [];
      let summary = `Imported ${result.total} questions (${result.inserted} new, ${result.updated} updated).`;
      if (mix) summary += ` Difficulty: ${mix.Easy} Easy · ${mix.Moderate} Moderate · ${mix.Hard} Hard.`;
      if (missed.length) {
        summary += ` ${missed.length} difficulty value(s) not recognised (${missed
          .slice(0, 3)
          .map((v) => `"${v}"`)
          .join(", ")}) — stored as Moderate; fix them in the JSON and import again.`;
      }
      setImportMessage(summary);
      setImportText("");
      await load();
      onChanged();
    } catch (e) {
      const err = e as Error & { errors?: { index: number; message: string }[] };
      setImportMessage(
        err.errors?.length
          ? `${err.message} ${err.errors.slice(0, 3).map((x) => `#${x.index + 1}: ${x.message}`).join(" · ")}`
          : err.message,
      );
    } finally {
      setImporting(false);
    }
  }

  /**
   * Difficulty is edited in place: an imported bank often arrives with one
   * value everywhere (usually "Medium" → Moderate), and retagging ten rows
   * should not mean ten round-trips through the full edit form.
   */
  async function updateDifficulty(id: string, next: Difficulty) {
    const previous = rows;
    setSavingDifficulty(id);
    setRows((current) => current.map((q) => (q.id === id ? { ...q, difficulty: next } : q)));
    try {
      const { error: updateError } = await supabaseBrowser()
        .from("questions")
        .update({ difficulty: next })
        .eq("id", id);
      if (updateError) throw new Error(updateError.message);
      setToast(`Difficulty set to ${next}`);
    } catch (e) {
      setRows(previous);
      setError(e instanceof Error ? e.message : "Could not update the difficulty.");
    } finally {
      setSavingDifficulty(null);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionHeader title="Question bank" subtitle={`${total.toLocaleString("en-IN")} published questions`} />
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-secondary btn-sm" onClick={() => setImportOpen(true)}>
            <Icon name="upload" size={14} /> Bulk JSON import
          </button>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setSeed(undefined);
              setFormOpen(true);
            }}
          >
            <Icon name="plus" size={14} /> Add manually
          </button>
        </div>
      </div>

      {toast && <Notice tone="success" icon="check">{toast}</Notice>}
      {error && <Notice tone="danger" icon="alert">{error}</Notice>}

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Icon name="search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
          <input
            className="input pl-9"
            placeholder="Search statement, chapter, concept or ID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="select w-auto" value={subject} onChange={(e) => setSubject(e.target.value as Subject | "all")}>
          <option value="all">All subjects</option>
          {SUBJECT_ORDER.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className="select w-auto" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="all">All types</option>
          <option value="MCQ">MCQ</option>
          <option value="NUMERICAL">Numerical</option>
        </select>
        <button className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          <Icon name="refresh" size={14} />
        </button>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Question ID</th>
              <th>Subject / Chapter</th>
              <th>Source</th>
              <th>Type</th>
              <th>Difficulty</th>
              <th>Answer</th>
              <th>Diagram</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="py-8 text-center text-sm muted"><Spinner size={15} /></td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={8} className="py-8 text-center text-sm muted">No questions match this filter.</td></tr>
            ) : (
              rows.map((q) => (
                <tr key={q.id}>
                  <td className="max-w-[140px] truncate font-mono text-[11px]">{q.id}</td>
                  <td>
                    <p className="flex items-center gap-1.5 text-xs font-medium"><SubjectDot subject={q.subject} /> {q.subject}</p>
                    <p className="text-[11px] muted">{q.chapter}</p>
                  </td>
                  <td className="whitespace-nowrap text-xs">
                    {q.year} · {q.session.replace("Session ", "S")}
                    {q.shift ? ` · ${q.shift}` : ""}
                  </td>
                  <td><span className="badge">{q.type}</span></td>
                  <td>
                    <select
                      className="select w-auto py-1 text-[11px]"
                      value={q.difficulty}
                      disabled={savingDifficulty === q.id}
                      onChange={(e) => void updateDifficulty(q.id, e.target.value as Difficulty)}
                      title="Change difficulty"
                      style={{
                        color:
                          q.difficulty === "Hard"
                            ? "var(--danger)"
                            : q.difficulty === "Easy"
                              ? "var(--success)"
                              : "var(--warn)",
                      }}
                    >
                      <option value="Easy">Easy</option>
                      <option value="Moderate">Moderate</option>
                      <option value="Hard">Hard</option>
                    </select>
                  </td>
                  <td className="font-mono text-xs">{q.correct_answer}</td>
                  <td>
                    {q.diagram_status === "attached" ? (
                      <span className="badge badge-success">attached</span>
                    ) : q.diagram_status === "missing_original" ? (
                      <span className="badge badge-warn">missing</span>
                    ) : (
                      <span className="badge">none</span>
                    )}
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <button
                        className="btn btn-ghost btn-sm p-1.5"
                        onClick={() => {
                          setSeed(q);
                          setFormOpen(true);
                        }}
                        title="Edit"
                      >
                        <Icon name="edit" size={14} />
                      </button>
                      <button
                        className="btn btn-ghost btn-sm p-1.5"
                        onClick={() => setDeleteTarget(q)}
                        title="Delete"
                        style={{ color: "var(--danger)" }}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs muted">
        <span>Page {page + 1} of {pageCount}</span>
        <div className="flex gap-2">
          <button className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</button>
          <button className="btn btn-secondary btn-sm" disabled={page + 1 >= pageCount} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      </div>

      <QuestionForm
        open={formOpen}
        onClose={() => setFormOpen(false)}
        initial={seed}
        onSaved={async (message) => {
          setToast(message);
          await load();
          onChanged();
        }}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete this question?"
        description={deleteTarget ? `${deleteTarget.subject} · ${deleteTarget.chapter} · ${deleteTarget.year}` : ""}
        confirmLabel="Delete permanently"
        tone="danger"
        loading={deleting}
        onConfirm={handleDelete}
      >
        <p className="text-sm muted">
          Papers and mock attempts that reference it will keep their stored results, but the question will
          disappear from future papers.
        </p>
      </ConfirmModal>

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Bulk JSON import"
        description="Paste an array of question objects. Existing IDs are updated; new IDs are inserted."
        size="lg"
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setImportOpen(false)}>Close</button>
            <button className="btn btn-primary" onClick={handleImport} disabled={importing || !importText.trim()}>
              {importing ? <Spinner size={14} /> : <Icon name="upload" size={14} />} Import
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {importMessage && (
            <Notice tone={importMessage.includes("Imported") ? "success" : "danger"} icon={importMessage.includes("Imported") ? "check" : "alert"}>
              {importMessage}
            </Notice>
          )}
          <p className="text-xs muted">
            Required fields: <code>year, session, subject, chapter, type, difficulty, statement_latex, correct_answer</code>.
            Difficulty accepts <code>Easy / Moderate / Hard</code>, synonyms (<code>Medium</code>, <code>Difficult</code>, <code>Tough</code>, <code>1/2/3</code>),
            labels such as <code>Easy (1)</code> / <code>Level 2</code> / <code>L3</code>, a nested <code>{'{"level": "Hard"}'}</code>,
            and the keys <code>difficulty, difficulty_level, level, complexity, hardness</code>;
            emphasis in <code>**bold**</code> is supported.
            Optional: <code>options_json</code> (A–D), <code>solution_latex, concept, concept_cluster, diagram_urls,
            diagram_status, source_ref, exam_date, shift, id</code>. Chapter names must match the chapter list (e.g. <code>Kinematics</code>, <code>Circular Motion</code>, <code>Semiconductors</code>); an unknown name is rejected with the closest matches. The NCERT title is read as the chapter it means (<code>Structure of Atom</code> → <code>Atomic Structure</code>); a name that covers two chapters is refused, so split that file.
          </p>
          {importPreview && "error" in importPreview && (
            <p className="text-xs muted">{importPreview.error}</p>
          )}
          {importPreview && "count" in importPreview && (
            <div className="space-y-2">
              <p className="text-xs muted">
                {importPreview.count.toLocaleString("en-IN")} question(s) ·{" "}
                <strong>{importPreview.mix.Easy} Easy</strong> · {importPreview.mix.Moderate} Moderate ·{" "}
                <strong>{importPreview.mix.Hard} Hard</strong>
              </p>
              {importPreview.unrecognised.length > 0 && (
                <Notice tone="warn" icon="alert">
                  {importPreview.total} difficulty value(s) will be stored as Moderate because they are not
                  recognised:{" "}
                  {importPreview.unrecognised.map(([label, n]) => `"${label}" ×${n}`).join(", ")}
                  {importPreview.total > importPreview.unrecognised.length ? " …" : ""}
                </Notice>
              )}
              {importPreview.chapters.length > 0 && (
                <p className="text-xs muted">
                  Chapters:{" "}
                  {importPreview.chapters.map((c) => `${c.name} ×${c.count}`).join(" · ")}
                  {importPreview.chapters.length === 6 ? " …" : ""}
                </p>
              )}
              {importPreview.renamed.length > 0 && (
                <p className="text-xs muted">
                  Read as:
                  {importPreview.renamed.map((r) => ` “${r.from}” → ${r.to}`).join(" ·")}
                  {importPreview.renamed.length === 4 ? " …" : ""}
                </p>
              )}
              {importPreview.unknownChapters.map((c) => (
                <Notice key={`${c.subject}-${c.name}`} tone="danger" icon="alert">
                  <strong>
                    “{c.name}” is not a {c.subject} chapter.
                  </strong>{" "}
                  {c.suggestions.length
                    ? `Did you mean ${c.suggestions.map((s) => `“${s}”`).join(" or ")}?`
                    : "Pick a name from the chapters page."}
                </Notice>
              ))}
              {importPreview.flattened && importPreview.unrecognised.length === 0 && (
                <Notice tone="warn" icon="alert">
                  Every question in this file is tagged the same way — the site will show them all as Moderate.
                  Check the source file if that is not intended.
                </Notice>
              )}
            </div>
          )}
          <textarea
            className="textarea font-mono text-[11px]"
            rows={12}
            placeholder='[{ "year": 2023, "session": "Session 1", "subject": "Physics", "chapter": "Kinematics", "type": "MCQ", "difficulty": "Moderate", "statement_latex": "…", "options_json": { "A": "…" }, "correct_answer": "B" }]'
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
          />
        </div>
      </Modal>
    </div>
  );
}
