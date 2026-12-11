"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { fetchQuestionsByIds } from "@/lib/data";
import { printDocAsPdf } from "@/lib/pdf/export";
import { MARKING, type GeneratedPaper, type MarkingPattern, type Question } from "@/lib/types";
import { formatDate, formatDateTime } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { EmptyState, Notice, Spinner, ConfirmModal } from "@/components/ui";
import { QuestionCard } from "@/components/question-card";
import { PaperSectionHeader, SectionNav } from "@/components/paper-section";
import { paperSections, SUBJECT_ACCENT } from "@/lib/sections";
import { PaperPdfDocs } from "@/components/pdf/pdf-docs";

type ExportKind = "questions" | "key" | "solutions";

const EXPORTS: { kind: ExportKind; label: string; icon: "file" | "clipboard" | "book"; docId: string }[] = [
  { kind: "questions", label: "Question Paper", icon: "file", docId: "pdf-doc-questions" },
  { kind: "key", label: "Answer Key", icon: "clipboard", docId: "pdf-doc-key" },
  { kind: "solutions", label: "Detailed Solutions", icon: "book", docId: "pdf-doc-solutions" },
];

const MODE_LABEL: Record<string, string> = {
  revision: "Revision",
  practice: "Practice",
  challenge: "Challenge",
  weak: "Weak Chapter",
};

export default function PaperPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { store, profile, loading: authLoading } = useAuth();
  const [paper, setPaper] = useState<GeneratedPaper | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [guestMarking, setGuestMarking] = useState<MarkingPattern | null>(null);
  const marking: MarkingPattern = profile?.marking_pattern ?? guestMarking ?? "2025_2026";

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const [found, savedMarking] = await Promise.all([
          store.getPaper(String(params.id)),
          store.getMarkingPattern(),
        ]);
        setGuestMarking(savedMarking);
        if (cancelled) return;
        if (!found) {
          setError("This paper could not be found. It may have been created in a different browser session.");
          return;
        }
        setPaper(found);
        const qs = await fetchQuestionsByIds(found.question_ids);
        if (!cancelled) setQuestions(qs);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load the paper.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, params.id, store]);

  const removePaper = async () => {
    if (!paper) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await store.deletePaper(paper.id);
      router.push("/activity");
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Could not delete this paper.");
      setDeleting(false);
    }
  };

  const marks = questions.length * 4;
  const sections = paperSections(questions);
  async function handleExport(kind: ExportKind) {
    setExportError(null);
    setExporting(kind);
    try {
      const doc = EXPORTS.find((e) => e.kind === kind)!;
      await printDocAsPdf({ docId: doc.docId });
      setExportError(null);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export failed.");
    } finally {
      setExporting(null);
    }
  }

  if (authLoading || loading) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm muted">
        <Spinner size={16} /> Loading paper…
      </div>
    );
  }

  if (error || !paper) {
    return (
      <EmptyState
        icon="alert"
        title="Paper unavailable"
        description={error ?? "This paper does not exist in the current storage."}
        action={
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" onClick={() => router.back()}>Go back</button>
            <Link href="/generate" className="btn btn-primary btn-sm">Generate a new paper</Link>
          </div>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <Link href="/generate" className="btn btn-ghost btn-sm -ml-2 mb-1">
          <Icon name="arrowLeft" size={14} /> Back to generator
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{paper.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="badge badge-primary">{MODE_LABEL[paper.mode] ?? paper.mode}</span>
              <span className="badge">{paper.subject_scope}</span>
              <span className="badge">{questions.length} questions</span>
              <span className="badge">{marks} marks</span>
              <span className="badge">{formatDate(paper.created_at)}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="Delete this paper"
              onClick={() => {
                setDeleteError(null);
                setConfirmDelete(true);
              }}
            >
              <Icon name="trash" size={14} style={{ color: "var(--danger)" }} /> Delete
            </button>
            {EXPORTS.map((e) => (
              <button
                key={e.kind}
                className={e.kind === "questions" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"}
                onClick={() => handleExport(e.kind)}
                disabled={exporting !== null || questions.length === 0}
              >
                {exporting === e.kind ? <Spinner size={13} /> : <Icon name={e.icon} size={14} />}
                {e.label}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-2 text-[11px] muted sm:text-right">
          Opens your browser&apos;s print dialog — choose <strong>Save as PDF</strong> as the destination. The
          file is real text, so maths stays sharp at any zoom and is searchable.
        </p>
      </div>

      {exportError && <Notice tone="warn" icon="alert" title="Export notice">{exportError}</Notice>}

      {questions.length < paper.question_ids.length && (
        <Notice tone="warn" icon="alert" title="Some questions are no longer available">
          {paper.question_ids.length - questions.length} question(s) were removed from the library by the
          admin. The paper shows the {questions.length} that remain.
        </Notice>
      )}

      <div className="card p-4 text-xs muted">
        <p className="font-semibold" style={{ color: "var(--fg)" }}>Exam instructions</p>
        <ul className="mt-1.5 list-inside list-disc space-y-0.5">
          <li>{questions.length} questions · {marks} marks · each question carries 4 marks.</li>
          <li>
            The paper is split into {sections.length} section{sections.length === 1 ? "" : "s"} —{" "}
            {sections.map((section) => `Section ${section.letter} ${section.subject} (${section.items.length})`).join(", ")}.
            Numbering runs straight through the paper.
          </li>
          <li>Marking scheme: {MARKING[marking].description}</li>
          <li>All questions are verbatim previous-year questions from the chapters you selected. Source year, date and shift are kept hidden so you can attempt the paper blind.</li>
          <li>Use the PDF exports for a printable exam layout (no question is split across pages).</li>
        </ul>
      </div>

      <SectionNav sections={sections} />

      <div className="space-y-7">
        {sections.map((section) => (
          <section key={section.letter} className="space-y-3">
            <PaperSectionHeader section={section} />
            {section.items.map((q, i) => (
              <QuestionCard
                key={q.id}
                question={q}
                index={section.firstNumber + i}
                showAnswer={false}
                accent={SUBJECT_ACCENT[section.subject]?.color}
              />
            ))}
          </section>
        ))}
      </div>

      <div className="flex justify-center pb-6">
        <Link href="/generate" className="btn btn-secondary btn-sm">
          <Icon name="refresh" size={14} /> Generate another paper
        </Link>
      </div>

      <p className="text-center text-[11px] muted">
        Paper created {formatDateTime(paper.created_at)} · exports include page numbers
      </p>

      {/* Off-screen A4 documents used by the PDF exporter */}
      <ConfirmModal
        open={confirmDelete}
        onClose={() => {
          if (deleting) return;
          setConfirmDelete(false);
          setDeleteError(null);
        }}
        title="Delete this paper?"
        description="It disappears from your history and from Recent activity. The questions themselves stay in the bank."
        confirmLabel="Delete paper"
        tone="danger"
        loading={deleting}
        onConfirm={removePaper}
      >
        {deleteError ? (
          <p className="rounded-lg px-2.5 py-2 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
            {deleteError}
          </p>
        ) : null}
      </ConfirmModal>

      <div className="pdf-host">
        <PaperPdfDocs
          paperTitle={paper.title}
          modeLabel={MODE_LABEL[paper.mode] ?? paper.mode}
          subjectScope={paper.subject_scope}
          questions={questions}
          generatedAt={formatDate(paper.created_at)}
          markingLabel={MARKING[marking].description}
        />
      </div>
    </div>
  );
}
