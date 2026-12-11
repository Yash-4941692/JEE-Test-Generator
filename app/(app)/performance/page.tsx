"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { chapterAccuracy } from "@/lib/scoring";
import { SUBJECTS, type MockAttempt, type Subject } from "@/lib/types";
import { formatDateTime, formatDuration, pct } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { EmptyState, Progress, SectionHeader, Spinner, Stat, SubjectDot, Tabs } from "@/components/ui";
import { LineChart } from "@/components/charts";

type Range = "5" | "10" | "all";

export default function PerformancePage() {
  const { store, user, loading: authLoading } = useAuth();
  const [attempts, setAttempts] = useState<MockAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>("10");
  const [error, setError] = useState<string | null>(null);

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

  const chrono = useMemo(
    () =>
      [...attempts]
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
        .slice(range === "all" ? 0 : -Number(range)),
    [attempts, range],
  );

  const chapterRows = useMemo(() => chapterAccuracy(attempts), [attempts]);
  const best = useMemo(() => [...attempts].sort((a, b) => b.total_marks - a.total_marks)[0], [attempts]);
  const avg = attempts.length
    ? Math.round(attempts.reduce((a, x) => a + x.accuracy, 0) / attempts.length)
    : 0;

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
            <Stat label="Average accuracy" value={`${avg}%`} hint="Across all attempts" icon="trending" tone={avg >= 60 ? "success" : "warn"} />
            <Stat
              label="Weakest chapter"
              value={chapterRows[0]?.chapter.slice(0, 18) ?? "—"}
              hint={chapterRows[0] ? `${chapterRows[0].accuracy}% accuracy` : ""}
              icon="alert"
              tone="danger"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <section className="card p-5 lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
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

            <section className="card p-5">
              <SectionHeader title="Subject averages" subtitle="Mean marks per subject" />
              <div className="space-y-3.5">
                {SUBJECTS.map((s) => {
                  const scores = attempts.map((a) => a.subject_scores?.[s as Subject]?.score ?? 0);
                  const maxScores = attempts.map((a) => a.subject_scores?.[s as Subject]?.max ?? 100);
                  const mean = Math.round(scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length));
                  const max = Math.round(maxScores.reduce((a, b) => a + b, 0) / Math.max(1, maxScores.length));
                  return (
                    <div key={s}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 font-medium"><SubjectDot subject={s} /> {s}</span>
                        <span className="tabular muted">{mean} / {max}</span>
                      </div>
                      <Progress value={mean} max={Math.max(1, max)} className="mt-1.5" tone={pct(mean, max) >= 60 ? "success" : "warn"} />
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          <section className="card p-5">
            <SectionHeader title="Chapter accuracy across all mocks" subtitle="Weakest first — data behind the Weak Chapter paper mode" />
            {chapterRows.length === 0 ? (
              <p className="text-sm muted">No answered questions yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Chapter</th>
                      <th>Subject</th>
                      <th className="text-right">Attempted</th>
                      <th className="text-right">Correct</th>
                      <th className="w-40">Accuracy</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {chapterRows.map((c) => (
                      <tr key={`${c.subject}-${c.chapter}`}>
                        <td className="font-medium">{c.chapter}</td>
                        <td><span className="flex items-center gap-1.5 text-xs"><SubjectDot subject={c.subject} /> {c.subject}</span></td>
                        <td className="text-right tabular">{c.attempts}</td>
                        <td className="text-right tabular">{c.correct}</td>
                        <td>
                          <div className="flex items-center gap-2">
                            <Progress value={c.accuracy} tone={c.accuracy >= 60 ? "success" : c.accuracy >= 35 ? "warn" : "danger"} height={6} />
                            <span className="w-9 text-right text-xs tabular">{c.accuracy}%</span>
                          </div>
                        </td>
                        <td>
                          <Link href="/generate" className="btn btn-ghost btn-sm text-xs" style={{ color: "var(--primary)" }}>
                            Practise
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card p-5">
            <SectionHeader title="Attempt history" subtitle="Open any attempt for the full report" />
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
                        <Link href={`/mock/report/${a.id}`} className="btn btn-secondary btn-sm text-xs">Report</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
