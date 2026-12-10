"use client";

import { useEffect, useState } from "react";
import { publishQuestions } from "@/lib/api-client";
import { SYLLABUS, SUBJECT_ORDER } from "@/lib/syllabus";
import type { Difficulty, Question, QuestionType, Session, Subject } from "@/lib/types";
import { Modal, Notice, Spinner } from "@/components/ui";
import { Icon } from "@/components/icons";

export interface QuestionFormSeed {
  id?: string;
  year?: number;
  session?: Session;
  exam_date?: string;
  shift?: string;
  subject?: Subject;
  chapter?: string;
  concept?: string;
  concept_cluster?: string;
  type?: QuestionType;
  difficulty?: Difficulty;
  statement_latex?: string;
  options_json?: Record<string, string>;
  correct_answer?: string;
  solution_latex?: string;
  solution_status?: Question["solution_status"];
  diagram_urls?: string[];
  diagram_status?: Question["diagram_status"];
  source_ref?: string;
}

const YEAR_NOW = new Date().getFullYear();

export function QuestionForm({
  open,
  onClose,
  initial,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initial?: QuestionFormSeed;
  onSaved: (message: string) => void;
}) {
  const editing = Boolean(initial?.id);

  const [subject, setSubject] = useState<Subject>(initial?.subject ?? "Physics");
  const [chapter, setChapter] = useState(initial?.chapter ?? SYLLABUS.Physics[0].name);
  const [year, setYear] = useState(initial?.year ?? YEAR_NOW);
  const [session, setSession] = useState<Session>(initial?.session ?? "Session 1");
  const [shift, setShift] = useState(initial?.shift ?? "");
  const [examDate, setExamDate] = useState(initial?.exam_date ?? "");
  const [type, setType] = useState<QuestionType>(initial?.type ?? "MCQ");
  const [difficulty, setDifficulty] = useState<Difficulty>(initial?.difficulty ?? "Moderate");
  const [statement, setStatement] = useState(initial?.statement_latex ?? "");
  const [options, setOptions] = useState<Record<string, string>>({
    A: initial?.options_json?.A ?? "",
    B: initial?.options_json?.B ?? "",
    C: initial?.options_json?.C ?? "",
    D: initial?.options_json?.D ?? "",
  });
  const [answer, setAnswer] = useState(initial?.correct_answer ?? "");
  const [solution, setSolution] = useState(initial?.solution_latex ?? "");
  const [concept, setConcept] = useState(initial?.concept ?? "");
  const [cluster, setCluster] = useState(initial?.concept_cluster ?? "");
  const [diagramUrls, setDiagramUrls] = useState((initial?.diagram_urls ?? []).join("\n"));
  const [diagramStatus, setDiagramStatus] = useState<Question["diagram_status"]>(
    initial?.diagram_status ?? "none",
  );
  const [sourceRef, setSourceRef] = useState(initial?.source_ref ?? "");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset when a different record is opened.
  useEffect(() => {
    if (!open) return;
    setSubject(initial?.subject ?? "Physics");
    setChapter(initial?.chapter ?? SYLLABUS[initial?.subject ?? "Physics"][0].name);
    setYear(initial?.year ?? YEAR_NOW);
    setSession(initial?.session ?? "Session 1");
    setShift(initial?.shift ?? "");
    setExamDate(initial?.exam_date ?? "");
    setType(initial?.type ?? "MCQ");
    setDifficulty(initial?.difficulty ?? "Moderate");
    setStatement(initial?.statement_latex ?? "");
    setOptions({
      A: initial?.options_json?.A ?? "",
      B: initial?.options_json?.B ?? "",
      C: initial?.options_json?.C ?? "",
      D: initial?.options_json?.D ?? "",
    });
    setAnswer(initial?.correct_answer ?? "");
    setSolution(initial?.solution_latex ?? "");
    setConcept(initial?.concept ?? "");
    setCluster(initial?.concept_cluster ?? "");
    setDiagramUrls((initial?.diagram_urls ?? []).join("\n"));
    setDiagramStatus(initial?.diagram_status ?? "none");
    setSourceRef(initial?.source_ref ?? "");
    setError(null);
  }, [open, initial]);

  function handleSubjectChange(next: Subject) {
    setSubject(next);
    if (!SYLLABUS[next].some((c) => c.name === chapter)) setChapter(SYLLABUS[next][0].name);
  }

  async function save() {
    setError(null);
    if (statement.trim().length < 5) return setError("The question statement is required.");
    if (!answer.trim()) return setError("The official answer is required — no guessing allowed.");
    if (type === "MCQ" && Object.values(options).filter((v) => v.trim()).length < 2) {
      return setError("An MCQ needs at least two options.");
    }
    if (diagramStatus === "attached" && !diagramUrls.trim()) {
      return setError("Attach at least one diagram URL, or set the status to 'missing_original'.");
    }

    setSaving(true);
    try {
      const payload = {
        id: initial?.id,
        year,
        session,
        exam_date: examDate,
        shift,
        subject,
        chapter,
        concept,
        concept_cluster: cluster,
        type,
        difficulty,
        statement_latex: statement,
        options_json: type === "MCQ" ? options : {},
        correct_answer: answer,
        solution_latex: solution,
        // Keep the original provenance when editing; a new solution typed by the admin
        // is the admin's own transcription of the official one.
        solution_status: initial?.solution_status ?? (solution.trim() ? "official" : "none"),
        diagram_urls: diagramUrls
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        diagram_status: diagramStatus,
        source_ref: sourceRef,
      };
      const { result } = await publishQuestions([payload]);
      onSaved(
        editing
          ? `Question updated (${result.updated} changed).`
          : `Question published (${result.inserted} new).`,
      );
      onClose();
    } catch (e) {
      const err = e as Error & { errors?: { message: string }[] };
      setError(err.errors?.length ? err.errors.map((x) => x.message).join("; ") : err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit question" : "Add previous-year question"}
      description={
        editing
          ? "Changes are validated and de-duplicated by question ID."
          : "Only add authentic questions from an official paper. Never fabricate content."
      }
      size="xl"
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? <Spinner size={14} /> : <Icon name="check" size={14} />}
            {editing ? "Save changes" : "Publish question"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Notice tone="danger" icon="alert">{error}</Notice>}

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Subject">
            <select className="select" value={subject} onChange={(e) => handleSubjectChange(e.target.value as Subject)}>
              {SUBJECT_ORDER.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Official chapter" className="sm:col-span-2">
            <select className="select" value={chapter} onChange={(e) => setChapter(e.target.value)}>
              {SYLLABUS[subject].map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
            </select>
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Year">
            <input className="input" type="number" min={2002} max={2100} value={year} onChange={(e) => setYear(Number(e.target.value))} />
          </Field>
          <Field label="Session">
            <select className="select" value={session} onChange={(e) => setSession(e.target.value as Session)}>
              <option value="Session 1">Session 1</option>
              <option value="Session 2">Session 2</option>
            </select>
          </Field>
          <Field label="Shift">
            <input className="input" placeholder="Shift 1" value={shift} onChange={(e) => setShift(e.target.value)} />
          </Field>
          <Field label="Exam date">
            <input className="input" placeholder="27 Jan 2024" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Question type">
            <select className="select" value={type} onChange={(e) => setType(e.target.value as QuestionType)}>
              <option value="MCQ">MCQ</option>
              <option value="NUMERICAL">Numerical</option>
            </select>
          </Field>
          <Field label="Difficulty">
            <select className="select" value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}>
              <option value="Easy">Easy</option>
              <option value="Moderate">Moderate</option>
              <option value="Hard">Hard</option>
            </select>
          </Field>
        </div>

        <Field label="Statement (LaTeX with $…$)">
          <textarea className="textarea font-mono text-xs" rows={5} value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="A particle moves with velocity $v = 2t\\,\\hat{i}$ …" />
        </Field>

        {type === "MCQ" && (
          <div className="grid gap-2 sm:grid-cols-2">
            {(["A", "B", "C", "D"] as const).map((key) => (
              <Field key={key} label={`Option ${key}`}>
                <input className="input font-mono text-xs" value={options[key] ?? ""} onChange={(e) => setOptions({ ...options, [key]: e.target.value })} />
              </Field>
            ))}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Official answer" hint={type === "MCQ" ? "A / B / C / D" : "Numerical value"}>
            <input className="input font-mono" value={answer} onChange={(e) => setAnswer(e.target.value)} />
          </Field>
          <Field label="Concept">
            <input className="input" value={concept} onChange={(e) => setConcept(e.target.value)} placeholder="Projectile on incline" />
          </Field>
        </div>

        <Field label="Concept cluster (for frequency analytics)">
          <input className="input" value={cluster} onChange={(e) => setCluster(e.target.value)} placeholder="Projectile motion" />
        </Field>

        <Field label="Official solution (LaTeX). Leave blank if the source has none.">
          <textarea className="textarea font-mono text-xs" rows={5} value={solution} onChange={(e) => setSolution(e.target.value)} />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Diagram URLs (one per line)">
            <textarea className="textarea font-mono text-xs" rows={3} value={diagramUrls} onChange={(e) => setDiagramUrls(e.target.value)} />
          </Field>
          <Field label="Diagram status">
            <select className="select" value={diagramStatus} onChange={(e) => setDiagramStatus(e.target.value as Question["diagram_status"])}>
              <option value="none">none — question needs no diagram</option>
              <option value="attached">attached — original diagram recovered</option>
              <option value="missing_original">missing_original — flagged, not redrawn</option>
            </select>
            <p className="mt-1 text-[11px] muted">Never redraw a missing diagram. Flag it instead.</p>
          </Field>
        </div>

        <Field label="Source reference">
          <input className="input" value={sourceRef} onChange={(e) => setSourceRef(e.target.value)} placeholder="JEE Main 2023 Session 1 · Shift 2 · p.14" />
        </Field>
      </div>
    </Modal>
  );
}

function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label className="label">{label}</label>
      {children}
      {hint && <p className="mt-1 text-[11px] muted">{hint}</p>}
    </div>
  );
}
