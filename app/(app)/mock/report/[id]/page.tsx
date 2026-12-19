"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { fetchQuestionsByIds } from "@/lib/data";
import { chapterStatsFromResults } from "@/lib/mock";
import { MARKING, SUBJECTS, type MockAttempt, type Question, type Subject } from "@/lib/types";
import { formatDateTime, formatDuration, pct } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { ConfirmModal, EmptyState, Notice, Progress, SectionHeader, Spinner, Stat, SubjectDot, Tabs } from "@/components/ui";
import { BarChart, LineChart } from "@/components/charts";
import { QuestionCard } from "@/components/question-card";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | "correct" | "incorrect" | "unattempted";

export default function MockReportPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { store, loading: authLoading } = useAuth();

  const [attempt, setAttempt] = useState<MockAttempt | null>(null);
  const [attempts, setAttempts] = useState<MockAttempt[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [subjectFilter, setSubjectFilter] = useState<Subject | "all">("all");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const [found, list] = await Promise.all([store.getAttempt(String(params.id)), store.listAttempts()]);
        if (cancelled) return;
        if (!found) {
          setError("This attempt could not be found in the current storage.");
          return;
        }
        setAttempt(found);
        setAttempts(list);
        const qs = await fetchQuestionsByIds(
          found.question_results.map((r) => r.question_id),
          found.question_sig,
        );
        if (!cancelled) setQuestions(qs);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load the report.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, params.id, store]);

  const chapters = useMemo(
    () => (attempt ? chapterStatsFromResults(attempt.question_results) : []),
    [attempt],
  );

  const progression = useMemo(() => {
    const chrono = [...attempts].sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
    return {
      labels: chrono.map((a) => new Date(a.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })),
      marks: chrono.map((a) => a.total_marks),
      accuracy: chrono.map((a) => a.accuracy),
    };
  }, [attempts]);

  const questionById = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);

  const filteredResults = useMemo(() => {
    if (!attempt) return [];
    return attempt.question_results.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (subjectFilter !== "all" && r.subject !== subjectFilter) return false;
      return true;
    });
  }, [attempt, statusFilter, subjectFilter]);

  const deleteAttempt = async () => {
    if (!attempt) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await store.deleteAttempt(attempt.id);
      router.push("/performance");
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Could not delete this attempt.");
      setDeleting(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm muted"><Spinner size={16} /> Building your report…</div>
    );
  }

  if (error || !attempt) {
    return (
      <EmptyState
        icon="alert"
        title="Report unavailable"
        description={error ?? "This attempt does not exist."}
        action={
          <button className="btn btn-secondary btn-sm" onClick={() => router.push("/performance")}>
            Back to performance
          </button>
        }
      />
    );
  }

  const accuracy = attempt.accuracy;
  // Infer which scheme was applied: a wrongly answered numerical scoring 0 means Pre-2025.
  const wrongNumerical = attempt.question_results.find((r) => r.type === "NUMERICAL" && r.status === "incorrect");
  const marking = wrongNumerical && wrongNumerical.marks_awarded === 0 ? MARKING.pre_2025 : MARKING["2025_2026"];
  const subjectBar = SUBJECTS.map((s) => ({
    subject: s,
    score: attempt.subject_scores?.[s]?.score ?? 0,
    max: attempt.subject_scores?.[s]?.max ?? 0,
  }));

  return (
    <div className="space-y-5">
      <div>
        <Link href="/performance" className="btn btn-ghost btn-sm -ml-2 mb-1">
          <Icon name="arrowLeft" size={14} /> Performance
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{attempt.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="badge badge-primary">{formatDateTime(attempt.created_at)}</span>
              {attempt.is_partial && <span className="badge badge-warn">Partial syllabus</span>}
              <span className="badge">{formatDuration(attempt.time_spent_sec)}</span>
              <span className="badge">{attempt.max_marks} max marks</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/mock" className="btn btn-secondary btn-sm"><Icon name="timer" size={14} /> New mock</Link>
            <Link href="/generate" className="btn btn-primary btn-sm"><Icon name="sparkles" size={14} /> Practice weak areas</Link>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setDeleteError(null);
                setConfirmDelete(true);
              }}
            >
              <Icon name="trash" size={14} style={{ color: "var(--danger)" }} /> Delete
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Total score"
          value={`${attempt.total_marks} / ${attempt.max_marks}`}
          hint={`${pct(attempt.total_marks, attempt.max_marks)}% of maximum`}
          icon="target"
          tone="brand"
        />
        <Stat label="Accuracy" value={`${accuracy}%`} hint={`${attempt.correct} correct of ${attempt.correct + attempt.incorrect} attempted`} icon="trending" tone={accuracy >= 60 ? "success" : "warn"} />
        <Stat label="Correct / Incorrect" value={`${attempt.correct} / ${attempt.incorrect}`} hint={`${attempt.unattempted} unattempted`} icon="check" />
        <Stat label="Time spent" value={formatDuration(attempt.time_spent_sec)} hint="Auto-submitted at 3h if unfinished" icon="timer" />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <section className="card min-w-0 p-5 lg:col-span-2">
          <SectionHeader title="Subject-wise marks" subtitle="Score vs maximum, by subject" />
          <BarChart
            labels={subjectBar.map((s) => s.subject.replace("Mathematics", "Maths"))}
            series={[
              { label: "Score", data: subjectBar.map((s) => s.score), color: "#4f46e5" },
              { label: "Maximum", data: subjectBar.map((s) => s.max), color: "#cbd5e1" },
            ]}
            height={230}
          />
          <div className="mt-3 space-y-2">
            {subjectBar.map((s) => (
              <div key={s.subject} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5"><SubjectDot subject={s.subject} /> {s.subject}</span>
                <span className="tabular muted">{s.score} / {s.max}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card min-w-0 p-5 lg:col-span-3">
          <SectionHeader title="Score progression" subtitle={`Across your ${attempts.length} mock attempt${attempts.length === 1 ? "" : "s"}`} />
          {attempts.length < 2 ? (
            <div className="grid h-[230px] place-items-center text-center text-sm muted">
              <div>
                <Icon name="chart" size={24} className="mx-auto mb-2 opacity-50" />
                Attempt another mock to see the trend line.
              </div>
            </div>
          ) : (
            <LineChart
              labels={progression.labels}
              series={[
                { label: "Marks", data: progression.marks, color: "#4f46e5" },
                { label: "Accuracy %", data: progression.accuracy, color: "#0d9488" },
              ]}
              height={230}
            />
          )}
        </section>
      </div>

      <section className="card min-w-0 p-5">
        <SectionHeader
          title="Chapter-wise accuracy"
          subtitle="Weakest chapters first — use these to pick your next revision target"
        />
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Chapter</th>
                <th>Subject</th>
                <th className="text-right">Attempted</th>
                <th className="text-right">Correct</th>
                <th className="text-right">Incorrect</th>
                <th className="w-40">Accuracy</th>
              </tr>
            </thead>
            <tbody>
              {chapters.map((c) => (
                <tr key={`${c.subject}-${c.chapter}`}>
                  <td className="font-medium">{c.chapter}</td>
                  <td><span className="flex items-center gap-1.5 text-xs"><SubjectDot subject={c.subject} /> {c.subject}</span></td>
                  <td className="text-right tabular">{c.total}</td>
                  <td className="text-right tabular" style={{ color: "var(--success)" }}>{c.correct}</td>
                  <td className="text-right tabular" style={{ color: "var(--danger)" }}>{c.incorrect}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <Progress value={c.accuracy} tone={c.accuracy >= 60 ? "success" : c.accuracy >= 35 ? "warn" : "danger"} height={6} />
                      <span className="w-9 text-right text-xs tabular">{c.accuracy}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Question-by-question review</h2>
            <p className="text-xs muted">Filter by outcome or subject, then open the worked solution.</p>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap gap-2">
            <Tabs<StatusFilter>
              tabs={[
                { id: "all", label: "All", badge: attempt.question_results.length },
                { id: "correct", label: "Correct", badge: attempt.correct },
                { id: "incorrect", label: "Incorrect", badge: attempt.incorrect },
                { id: "unattempted", label: "Skipped", badge: attempt.unattempted },
              ]}
              value={statusFilter}
              onChange={setStatusFilter}
            />
            <Tabs<Subject | "all">
              tabs={[
                { id: "all", label: "PCM" },
                ...SUBJECTS.map((s) => ({ id: s, label: s })),
              ]}
              value={subjectFilter}
              onChange={setSubjectFilter}
            />
          </div>
        </div>

        <div className="space-y-3">
          {filteredResults.length === 0 && (
            <Notice tone="info" icon="info">No questions match this filter.</Notice>
          )}
          {filteredResults.map((result) => {
            const question = questionById.get(result.question_id);
            if (!question) {
              return (
                <div key={result.question_id} className="card p-4 text-sm muted">
                  Question <code>{result.question_id}</code> was removed from the library.
                </div>
              );
            }
            const index = attempt.question_results.findIndex((r) => r.question_id === result.question_id) + 1;
            return (
              <QuestionCard
                key={result.question_id}
                question={question}
                index={index}
                showAnswer
                result={result}
                selectedAnswer={result.selected_answer}
              />
            );
          })}
        </div>
      </section>

      <p className="text-center text-xs muted">
        Marking applied: {marking.description}
        {attempt.is_partial && " · Partial-syllabus attempt"}
      </p>

      <ConfirmModal
        open={confirmDelete}
        title="Delete this attempt?"
        description={`${attempt.title} · ${formatDateTime(attempt.created_at)} will be removed from your performance history, along with its chapter figures and this review. This cannot be undone.`}
        confirmLabel="Delete attempt"
        tone="danger"
        loading={deleting}
        onConfirm={() => void deleteAttempt()}
        onClose={() => {
          if (!deleting) setConfirmDelete(false);
        }}
      >
        {deleteError ? <p className="text-xs" style={{ color: "var(--danger)" }}>{deleteError}</p> : null}
      </ConfirmModal>
    </div>
  );
}
