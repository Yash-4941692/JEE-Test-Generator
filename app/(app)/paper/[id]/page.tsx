"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { displayName } from "@/lib/user-name";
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
import { usePaperSolutions } from "@/lib/paper-solutions";
import { SolutionVote } from "@/components/solution-vote";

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
  real_paper: "Real JEE Main Paper",
};

export default function PaperPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { store, profile, loading: authLoading, user } = useAuth();
  const [paper, setPaper] = useState<GeneratedPaper | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  /** How many questions here were already in one of the reader's last papers. */
  const [reused, setReused] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const solutionsCardRef = useRef<HTMLDivElement>(null);
  const [guestMarking, setGuestMarking] = useState<MarkingPattern | null>(null);
  const marking: MarkingPattern = profile?.marking_pattern ?? guestMarking ?? "2025_2026";

  // Solutions are written for the paper as a whole, not question by question:
  // the export must be complete before it is printed.
  const canWriteSolutions = Boolean(user);
  const { entries: solutions, missing, run, writeMissing, cancel } = usePaperSolutions(
    questions,
    canWriteSolutions,
  );
  const writtenCount = Object.values(solutions).filter((solution) => solution.source === "written").length;
  const verifiedCount = Object.values(solutions).filter((solution) => solution.verified).length;

  useEffect(() => {
    // Read straight off the URL: no Suspense boundary needed, and the note is
    // decoration — losing it costs nothing.
    const param = new URLSearchParams(window.location.search).get("reused");
    setReused(param === null ? null : Number(param));
  }, []);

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
        const qs = await fetchQuestionsByIds(found.question_ids, found.question_sig);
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

  const isRealPaper = paper?.mode === "real_paper";
  const marks = questions.length * 4;
  const sections = paperSections(questions);
  // Starting a run from the header button must not look like nothing happened:
  // bring the progress card into view while the dialog is still closed.
  useEffect(() => {
    if (run.phase === "running") solutionsCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [run.phase]);

  /** The print engine snapshots real DOM, so state has to be painted first. */
  const nextPaint = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

  async function handleExport(kind: ExportKind) {
    if (exporting || !questions.length) return;
    setExportError(null);
    setExporting(kind);
    try {
      if (kind === "solutions" && missing.length > 0) {
        // A solutions document full of "no solution here" is the bug being fixed:
        // write every missing one before the dialog opens.
        const result = await writeMissing();
        if (!result.allDone) {
          setExportError(
            canWriteSolutions
              ? `${result.failed} solution(s) could not be written just now. The document prints the rest — press "Detailed Solutions" again to retry.`
              : "Sign in to have the missing solutions written. Right now the document prints only the ones already stored in the bank.",
          );
        }
        await nextPaint();
      }
      const doc = EXPORTS.find((e) => e.kind === kind)!;
      await printDocAsPdf({ docId: doc.docId });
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
        <Link href={isRealPaper ? "/generate?tab=real" : "/generate"} className="btn btn-ghost btn-sm -ml-2 mb-1">
          <Icon name="arrowLeft" size={14} /> Back to generator
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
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

      {reused !== null && (
        <div className="card p-3 text-xs muted">
          {reused === 0
            ? "Every question here is new to you — nothing on this paper came from your last 30 papers."
            : `${reused} of these ${questions.length} questions appeared in one of your recent papers. The chapters you chose do not hold enough unseen questions to fill the paper on their own.`}
        </div>
      )}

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
          <li>
            {isRealPaper
              ? `All questions are verbatim from ${paper.title}, in official section order with no questions mixed from other dates.`
              : "All questions are verbatim previous-year questions from the chapters you selected. Source year, date and shift are kept hidden so you can attempt the paper blind."}
          </li>
          <li>Use the PDF exports for a printable exam layout (no question is split across pages).</li>
        </ul>
      </div>

      <div className="card p-4" ref={solutionsCardRef}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold">Detailed solutions</p>
            <p className="mt-1 text-xs muted">
              {questions.length === 0
                ? "This paper has no questions loaded yet."
                : missing.length === 0
                  ? writtenCount > 0
                    ? `All ${questions.length} questions now carry a worked solution — ${verifiedCount} from the bank (printed as verified) and ${writtenCount} written for this paper.`
                    : `All ${questions.length} questions already carry a worked solution in the bank; the document prints them marked verified.`
                  : `${verifiedCount} of ${questions.length} questions already carry a worked solution in the bank; the other ${missing.length} are written the first time you export the solutions.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void writeMissing()}
              disabled={missing.length === 0 || run.phase === "running" || exporting !== null}
              title={canWriteSolutions ? undefined : "Sign in to have solutions written"}
            >
              <Icon name="sparkles" size={14} />
              {missing.length > 0 ? `Write ${missing.length} missing` : "All solutions written"}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleExport("solutions")}
              disabled={exporting !== null || run.phase === "running" || questions.length === 0}
            >
              {exporting === "solutions" ? <Spinner size={13} /> : <Icon name="book" size={14} />} Print solutions
            </button>
          </div>
        </div>

        {run.phase === "running" && (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5" role="status" aria-live="polite">
                <Spinner size={12} />
                <span className="truncate">
                  Writing solution {Math.min(run.done + 1, run.total)} of {run.total}
                  {run.current.length > 0 ? ` · ${run.current.join(", ")}` : ""}
                </span>
              </span>
              <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={cancel}>
                Stop
              </button>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: "var(--surface-3)" }}>
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${run.total ? Math.max(4, Math.round((run.done / run.total) * 100)) : 4}%`,
                  backgroundColor: "var(--primary)",
                }}
              />
            </div>
            <p className="text-[11px] muted">
              Each one is written, then checked against the official answer key. Keep this tab open — the document
              prints as soon as the last solution lands.
            </p>
          </div>
        )}

        {run.phase !== "running" && run.message && (
          <p
            className="mt-3 rounded-lg px-2.5 py-2 text-xs"
            style={{ backgroundColor: "var(--warn-soft)", color: "var(--fg-soft)" }}
          >
            {run.message}
          </p>
        )}

        {questions.length > 0 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold" style={{ color: "var(--fg-soft)" }}>
              Every question — verified, written, and a verdict on each solution
            </summary>
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {sections.flatMap((section) =>
                section.items.map((question, i) => {
                  const solution = solutions[question.id];
                  return (
                    <li
                      key={question.id}
                      className="flex items-center gap-2 rounded-lg border px-2 py-1 text-[11px]"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <span className="font-semibold">Q{section.firstNumber + i}</span>
                      <span className="min-w-0 flex-1 truncate muted">
                        {question.id} · {question.chapter}
                      </span>
                      {solution ? (
                        solution.verified ? (
                          <span className="badge badge-success">Verified</span>
                        ) : (
                          <span className="badge">Written</span>
                        )
                      ) : (
                        <span className="badge badge-warn">Not written</span>
                      )}
                      {solution ? (
                        <SolutionVote
                          questionId={question.id}
                          solution={solution.latex}
                          signature={solution.signature}
                        />
                      ) : null}
                    </li>
                  );
                }),
              )}
            </ul>
          </details>
        )}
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
          solutions={solutions}
          viewerLabel={profile ? displayName(user, profile) : null}
          isRealPaper={isRealPaper}
        />
      </div>
    </div>
  );
}
