"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { chapterSeries } from "@/lib/scoring";
import { chapterStatsFromResults } from "@/lib/mock";
import { SUBJECTS, type MockAttempt, type Subject } from "@/lib/types";
import { formatDateTime, formatDuration, pct } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { ConfirmModal, EmptyState, Progress, SectionHeader, Spinner, Stat, SubjectDot, Tabs } from "@/components/ui";
import { LineChart } from "@/components/charts";

type Range = "5" | "10" | "all";

export default function PerformancePage() {
  const { store, user, loading: authLoading } = useAuth();
  const [attempts, setAttempts] = useState<MockAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>("10");
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<MockAttempt | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await store.listAttempts();
        if (!cancelled) setAttempts(list);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load attempts.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, store, user?.id]);

  const removeAttempt = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await store.deleteAttempt(pendingDelete.id);
      setAttempts((prev) => prev.filter((a) => a.id !== pendingDelete.id));
      setPendingDelete(null);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Could not delete this attempt.");
    } finally {
      setDeleting(false);
    }
  };

  const chrono = useMemo(
    () =>
      [...attempts]
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
        .slice(range === "all" ? 0 : -Number(range)),
    [attempts, range],
  );

  // Chapter analytics are per mock: two attempts are two different exams, so
  // they are compared column by column, never added together.
  const series = useMemo(() => chapterSeries(chrono), [chrono]);
  const chapterRows = useMemo(
    () =>
      [...series].sort((a, b) => {
        const la = a.latest ?? -1;
        const lb = b.latest ?? -1;
        if (la !== lb) return la - lb;
        return a.chapter.localeCompare(b.chapter);
      }),
    [series],
  );

  // "Weakest chapter" describes the most recent mock, not a blend of them all.
  const newest = attempts[0];
  const weakest = useMemo(() => {
    if (!newest) return null;
    const rows = chapterStatsFromResults(newest.question_results).filter((r) => r.correct + r.incorrect > 0);
    return rows[0] ?? null;
  }, [newest]);

  const best = useMemo(() => [...attempts].sort((a, b) => b.total_marks - a.total_marks)[0], [attempts]);
  const latestAccuracy = newest?.accuracy ?? null;
  const previousAccuracy = attempts[1]?.accuracy ?? null;

  if (authLoading || loading) {
    return <div className="flex items-center gap-2 py-20 text-sm muted"><Spinner size={16} /> Loading performance…</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Performance</h1>
          <p className="mt-1 text-sm muted">Every attempt, chapter-wise accuracy and score trends.</p>
        </div>
        <Link href="/mock" className="btn btn-primary btn-sm">
          <Icon name="timer" size={14} /> Start a mock
        </Link>
      </div>

      {error && <p className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}

      {attempts.length === 0 ? (
        <EmptyState
          icon="chart"
          title="No mock attempts yet"
          description="Attempt a full-length or partial CBT to unlock score progression, accuracy trends and chapter diagnostics."
          action={<Link href="/mock" className="btn btn-primary btn-sm">Open mock console</Link>}
        />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Attempts" value={attempts.length} hint={`${attempts.filter((a) => a.is_partial).length} partial`} icon="timer" />
            <Stat label="Best score" value={best ? `${best.total_marks}` : "—"} hint={best ? `of ${best.max_marks} · ${formatDateTime(best.created_at)}` : ""} icon="target" tone="success" />
            <Stat
              label="Accuracy, latest mock"
              value={latestAccuracy === null ? "—" : `${latestAccuracy}%`}
              hint={
                previousAccuracy === null
                  ? "No earlier mock to compare with"
                  : `previous mock ${previousAccuracy}% · ${latestAccuracy === previousAccuracy ? "no change" : latestAccuracy! > previousAccuracy ? "up" : "down"}`
              }
              icon="trending"
              tone={latestAccuracy !== null && latestAccuracy >= 60 ? "success" : "warn"}
            />
            <Stat
              label="Weakest chapter"
              value={weakest ? weakest.chapter.slice(0, 18) : "—"}
              hint={weakest ? `${weakest.accuracy}% in your latest mock` : "No attempted chapter yet"}
              icon="alert"
              tone="danger"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <section className="card min-w-0 p-5 lg:col-span-2">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <SectionHeader title="Score & accuracy trend" subtitle="Chronological mock attempts" />
                <Tabs<Range>
                  tabs={[
                    { id: "5", label: "5" },
                    { id: "10", label: "10" },
                    { id: "all", label: "All" },
                  ]}
                  value={range}
                  onChange={setRange}
                />
              </div>
              <LineChart
                labels={chrono.map((a) => new Date(a.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }))}
                series={[
                  { label: "Total marks", data: chrono.map((a) => a.total_marks), color: "#4f46e5" },
                  { label: "Accuracy %", data: chrono.map((a) => a.accuracy), color: "#0d9488" },
                ]}
                height={260}
              />
            </section>

            <section className="card min-w-0 p-5">
              <SectionHeader
                title="Subjects — latest vs previous"
                subtitle="Your most recent mock beside the one before it, never an average of both"
              />
              <div className="space-y-3.5">
                {SUBJECTS.map((sub) => {
                  const now = newest?.subject_scores?.[sub as Subject];
                  const before = attempts[1]?.subject_scores?.[sub as Subject];
                  const latestScore = now?.score ?? 0;
                  const latestMax = now?.max ?? 0;
                  const delta = now && before ? latestScore - before.score : null;
                  return (
                    <div key={sub}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 font-medium">
                          <SubjectDot subject={sub} /> {sub}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="tabular muted">
                            {latestScore} / {latestMax || "—"}
                          </span>
                          {delta === null ? (
                            <span className="text-[10px] muted" title="No earlier mock to compare with">—</span>
                          ) : delta === 0 ? (
                            <span className="text-[10px] muted">no change</span>
                          ) : (
                            <span
                              className="text-[10px] font-medium tabular"
                              style={{ color: delta > 0 ? "var(--success)" : "var(--danger)" }}
                              title={`${delta > 0 ? "Up" : "Down"} ${Math.abs(delta)} marks against the previous mock`}
                            >
                              {delta > 0 ? "▲" : "▼"} {Math.abs(delta)}
                            </span>
                          )}
                        </span>
                      </div>
                      <Progress
                        value={latestScore}
                        max={Math.max(1, latestMax)}
                        className="mt-1.5"
                        tone={pct(latestScore, Math.max(1, latestMax)) >= 60 ? "success" : "warn"}
                      />
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 text-[11px] muted">
                {attempts.length < 2
                  ? "Take a second mock and each subject gets a comparison."
                  : `Comparing ${newest ? formatDateTime(newest.created_at) : ""} with the mock before it.`}
              </p>
            </section>
          </div>

          <section className="card min-w-0 p-5">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <SectionHeader
                title="Chapter performance, mock by mock"
                subtitle="Each column is one mock. Nothing is added together across attempts — the trend compares a chapter with how it went the time before."
              />
              <Tabs<Range>
                tabs={[
                  { id: "5", label: "Last 5" },
                  { id: "10", label: "Last 10" },
                  { id: "all", label: "All" },
                ]}
                value={range}
                onChange={setRange}
              />
            </div>
            {chapterRows.length === 0 ? (
              <p className="text-sm muted">No answered questions yet.</p>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Chapter</th>
                        <th>Subject</th>
                        {chrono.map((a, i) => (
                          <th key={a.id} className="text-right align-bottom">
                            <span className="block whitespace-nowrap">Mock {i + 1}</span>
                            <span className="block whitespace-nowrap text-[10px] font-normal muted">
                              {new Date(a.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                            </span>
                          </th>
                        ))}
                        <th className="text-right">Trend</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {chapterRows.map((c) => (
                        <tr key={`${c.subject}-${c.chapter}`}>
                          <td className="font-medium">{c.chapter}</td>
                          <td>
                            <span className="flex items-center gap-1.5 text-xs">
                              <SubjectDot subject={c.subject} /> {c.subject}
                            </span>
                          </td>
                          {c.points.map((point, i) => (
                            <td key={`${c.chapter}-${i}`} className="text-right tabular text-xs">
                              {point === null ? (
                                <span className="muted" title="This chapter was not part of that mock">—</span>
                              ) : point.attempted === 0 ? (
                                <span className="muted" title="Asked in this mock, left blank">0/0</span>
                              ) : (
                                <span
                                  style={{ color: accuracyColor(point.accuracy) }}
                                  title={`${point.correct} of ${point.attempted} attempted · ${point.accuracy}%`}
                                >
                                  {point.correct}/{point.attempted}
                                </span>
                              )}
                            </td>
                          ))}
                          <td className="text-right">
                            <TrendPill delta={c.delta} />
                          </td>
                          <td>
                            <Link
                              href="/generate"
                              className="btn btn-ghost btn-sm text-xs"
                              style={{ color: "var(--primary)" }}
                            >
                              Practise
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-[11px] muted">
                  Each cell is <strong>correct / attempted</strong> inside that single mock. “—” means the chapter was
                  not in that paper, “0/0” means it was asked and left blank. Off by default, an attempt is a whole
                  exam — it is never folded into another one.
                </p>
              </>
            )}
          </section>

          <section className="card min-w-0 p-5">
            <SectionHeader
              title="Attempt history"
              subtitle="Every attempt is kept as its own exam — open one for the full report, or delete the ones you do not want to keep."
            />
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Attempt</th>
                    <th>Date</th>
                    <th className="text-right">Score</th>
                    <th className="text-right">Accuracy</th>
                    <th className="text-right">C / I / U</th>
                    <th className="text-right">Time</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {attempts.map((a) => (
                    <tr key={a.id}>
                      <td className="font-medium">
                        {a.title}
                        {a.is_partial && <span className="badge badge-warn ml-2">partial</span>}
                      </td>
                      <td className="whitespace-nowrap text-xs muted">{formatDateTime(a.created_at)}</td>
                      <td className="text-right tabular font-semibold">{a.total_marks}<span className="muted">/{a.max_marks}</span></td>
                      <td className="text-right tabular">{a.accuracy}%</td>
                      <td className="text-right tabular text-xs">
                        <span style={{ color: "var(--success)" }}>{a.correct}</span> /{" "}
                        <span style={{ color: "var(--danger)" }}>{a.incorrect}</span> /{" "}
                        <span className="muted">{a.unattempted}</span>
                      </td>
                      <td className="text-right tabular text-xs muted">{formatDuration(a.time_spent_sec)}</td>
                      <td>
                        <div className="flex items-center justify-end gap-1">
                          <Link href={`/mock/report/${a.id}`} className="btn btn-secondary btn-sm text-xs">Report</Link>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm px-1.5"
                            title="Delete this attempt"
                            aria-label={`Delete ${a.title}`}
                            onClick={() => {
                              setDeleteError(null);
                              setPendingDelete(a);
                            }}
                          >
                            <Icon name="trash" size={13} style={{ color: "var(--danger)" }} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="Delete this attempt?"
        description={
          pendingDelete
            ? `${pendingDelete.title} · ${formatDateTime(pendingDelete.created_at)}. Its score, chapter figures and question review are removed from your performance history. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete attempt"
        tone="danger"
        loading={deleting}
        onConfirm={() => void removeAttempt()}
        onClose={() => {
          if (!deleting) setPendingDelete(null);
        }}
      >
        {deleteError ? <p className="text-xs" style={{ color: "var(--danger)" }}>{deleteError}</p> : null}
      </ConfirmModal>
    </div>
  );
}

function accuracyColor(accuracy: number): string {
  if (accuracy >= 60) return "var(--success)";
  if (accuracy >= 35) return "var(--warn)";
  return "var(--danger)";
}

/** Up / down / flat against the previous mock that asked the same chapter. */
function TrendPill({ delta }: { delta: number | null }) {
  if (delta === null) return <span className="text-xs muted" title="Asked in one mock only so far">—</span>;
  if (delta === 0) return <span className="text-xs muted">no change</span>;
  const up = delta > 0;
  return (
    <span
      className="inline-flex items-center gap-1 text-xs font-medium tabular"
      style={{ color: up ? "var(--success)" : "var(--danger)" }}
      title={`${up ? "Up" : "Down"} ${Math.abs(delta)} percentage points against the previous mock`}
    >
      <span aria-hidden>{up ? "▲" : "▼"}</span>
      {Math.abs(delta)} pts
    </span>
  );
}
