"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useChapterData } from "@/lib/use-chapters";
import { chapterAccuracy } from "@/lib/scoring";
import { MOCK_STRUCTURE } from "@/lib/generator";
import { remainingSeconds } from "@/lib/mock";
import type { GeneratedPaper, MockAttempt, MockState } from "@/lib/types";
import { MARKING } from "@/lib/types";
import { SUBJECT_ORDER, TOTAL_UNITS } from "@/lib/syllabus";
import { formatDuration, nextSunday, relativeTime, formatDate } from "@/lib/utils";
import { firstName } from "@/lib/user-name";
import { Icon } from "@/components/icons";
import { ConfirmModal, EmptyState, Notice, Progress, Spinner, Stat, SubjectDot } from "@/components/ui";
import { LineChart } from "@/components/charts";

export default function DashboardPage() {
  const { store, profile, user, isAdmin, loading: authLoading } = useAuth();
  const chapters = useChapterData();
  const [attempts, setAttempts] = useState<MockAttempt[]>([]);
  const [papers, setPapers] = useState<GeneratedPaper[]>([]);
  const [activeMock, setActiveMock] = useState<MockState | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<
    { kind: "paper" | "mock"; id: string; title: string } | null
  >(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const [a, p, m] = await Promise.all([store.listAttempts(), store.listPapers(), store.getActiveMock()]);
        if (cancelled) return;
        setAttempts(a);
        setPapers(p);
        setActiveMock(m);
      } catch (e) {
        console.error(e);
      } finally {
        if (!cancelled) setLoadingData(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store, authLoading, user?.id]);

  /**
   * Deleting from here is the same operation as on the Activity page, so the
   * recent list is not a dead end that sends you hunting for the item first.
   */
  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      if (pendingDelete.kind === "paper") {
        await store.deletePaper(pendingDelete.id);
        setPapers((list) => list.filter((p) => p.id !== pendingDelete.id));
      } else {
        await store.deleteAttempt(pendingDelete.id);
        setAttempts((list) => list.filter((a) => a.id !== pendingDelete.id));
      }
      setPendingDelete(null);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Could not delete this item.");
    } finally {
      setDeleting(false);
    }
  }

  const readiness = useMemo(() => {
    const missing = chapters.availability
      .map((a) => ({
        subject: a.subject,
        mcqShort: Math.max(0, MOCK_STRUCTURE.mcqPerSubject - a.selectedMcq),
        numShort: Math.max(0, MOCK_STRUCTURE.numericalPerSubject - a.selectedNumerical),
      }))
      .filter((m) => m.mcqShort > 0 || m.numShort > 0);
    return { ready: missing.length === 0 && chapters.availability.some((a) => a.selectedUnits > 0), missing };
  }, [chapters.availability]);

  const weekly = useMemo(() => {
    const buckets = new Map<number, { total: number; max: number; count: number }>();
    for (const attempt of attempts) {
      const d = new Date(attempt.created_at);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      const key = d.getTime();
      const bucket = buckets.get(key) ?? { total: 0, max: 0, count: 0 };
      bucket.total += attempt.total_marks;
      bucket.max += attempt.max_marks;
      bucket.count += 1;
      buckets.set(key, bucket);
    }
    const weeks = [...buckets.entries()].sort((a, b) => a[0] - b[0]).slice(-8);
    return {
      labels: weeks.map(([ts]) => new Date(ts).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })),
      scores: weeks.map(([, b]) => Math.round((b.total / Math.max(1, b.max)) * 100)),
      accuracy: weeks.map(([, b]) => Math.round((b.total / Math.max(1, b.max)) * 100)),
      empty: weeks.length === 0,
    };
  }, [attempts]);

  const chapterRanking = useMemo(() => chapterAccuracy(attempts), [attempts]);
  const weakest = chapterRanking.slice(0, 4);
  const strongest = chapterRanking.filter((c) => c.accuracy >= 60).slice(-4).reverse();
  const avgAccuracy = attempts.length
    ? Math.round(attempts.reduce((acc, a) => acc + a.accuracy, 0) / attempts.length)
    : 0;
  const activeRemaining = activeMock ? remainingSeconds(activeMock) : 0;
  const marking = profile?.marking_pattern ?? chapters.marking;
  const sunday = nextSunday();

  if (authLoading || chapters.loading) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm muted">
        <Spinner size={16} /> Preparing your dashboard…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider muted">
            {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight">
            {user || profile
              ? `Welcome back, ${firstName(user, profile)}${isAdmin ? " — Admin" : ""} 👋`
              : "Your JEE Main workspace"}
          </h1>
          <p className="mt-1 text-sm muted">
            {user ? "Synced to your account" : "Guest mode — progress is saved in this browser"} ·{" "}
            {MARKING[marking].label}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/generate" className="btn btn-primary btn-sm">
            <Icon name="sparkles" size={15} /> Generate paper
          </Link>
          <Link href="/mock" className="btn btn-secondary btn-sm">
            <Icon name="timer" size={15} /> Sunday mock
          </Link>
        </div>
      </div>

      {activeMock && activeRemaining > 0 && (
        <div className="card flex flex-wrap items-center justify-between gap-3 border-l-4 p-4" style={{ borderLeftColor: "var(--primary)" }}>
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl" style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}>
              <Icon name="timer" size={18} />
            </span>
            <div>
              <p className="text-sm font-semibold">Mock in progress — {activeMock.title}</p>
              <p className="text-xs muted">
                {formatDuration(activeRemaining)} remaining · saved {relativeTime(activeMock.updated_at)}
              </p>
            </div>
          </div>
          <Link href="/mock/run" className="btn btn-primary btn-sm">
            Resume test <Icon name="arrowRight" size={14} />
          </Link>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Eligible PYQs"
          value={chapters.totalSelectedQuestions.toLocaleString("en-IN")}
          hint={`${chapters.availability.reduce((a, s) => a + s.selectedUnits, 0)} chapters selected`}
          icon="database"
          tone="brand"
        />
        <Stat
          label="Available chapters"
          value={`${chapters.availability.reduce((a, s) => a + s.availableUnits, 0)} / ${TOTAL_UNITS}`}
          hint="Published in the library"
          icon="book"
        />
        <Stat label="Mocks attempted" value={attempts.length} hint={attempts.length ? `Last ${relativeTime(attempts[0].created_at)}` : "No attempts yet"} icon="timer" />
        <Stat
          label="Average accuracy"
          value={`${avgAccuracy}%`}
          hint={attempts.length ? "Across all mocks" : "Attempt a mock to unlock"}
          icon="target"
          tone={avgAccuracy >= 60 ? "success" : avgAccuracy > 0 ? "warn" : "default"}
        />
      </div>

      {chapters.availability.every((a) => a.availableUnits === 0) ? (
        <section className="card overflow-hidden">
          <div className="border-b px-5 py-4" style={{ borderColor: "var(--border)" }}>
            <h2 className="flex items-center gap-2 font-semibold">
              <Icon name="sparkles" size={17} /> Set up the question bank
            </h2>
            <p className="mt-0.5 text-sm muted">
              The library is intentionally empty — no question is ever generated or invented. Here is how it
              fills up:
            </p>
          </div>
          <ol className="grid gap-3 px-5 py-4 sm:grid-cols-3">
            {[
              {
                n: 1,
                title: "Questions enter the bank",
                body: "Each one is imported verbatim with its official answer key and tagged to an NTA chapter.",
              },
              {
                n: 2,
                title: "Chapters unlock automatically",
                body: "A chapter becomes selectable the moment it has at least one published PYQ.",
              },
              {
                n: 3,
                title: "Select and practise",
                body: "Pick chapters here, then generate focused papers or attempt the Sunday CBT.",
              },
            ].map((step) => (
              <li key={step.n} className="flex gap-2.5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold" style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}>
                  {step.n}
                </span>
                <div>
                  <p className="text-sm font-medium">{step.title}</p>
                  <p className="text-xs muted">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2 px-5 pb-4">
            {profile?.is_admin ? (
              <Link href="/admin" className="btn btn-primary btn-sm">
                <Icon name="upload" size={14} /> Open Admin Panel
              </Link>
            ) : (
              <span className="text-xs muted">
                Ask your administrator to publish chapter PYQs — or, if you are setting this up, claim admin
                access from the Admin Panel.
              </span>
            )}
            <Link href="/chapters" className="btn btn-secondary btn-sm">Browse all {TOTAL_UNITS} chapters</Link>
          </div>
        </section>
      ) : chapters.effectiveSelected.length === 0 ? (
        <Notice tone="warn" icon="alert" title="Select your chapters to begin">
          Choose the chapters you have revised. Papers and mocks will use <strong>only</strong> those chapters.{" "}
          <Link href="/chapters" className="link">Select chapters →</Link>
        </Notice>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-5">
        <section className="card p-5 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-semibold">Syllabus completion</h2>
              <p className="text-xs muted">Selected vs. available chapters, by subject</p>
            </div>
            <Link href="/chapters" className="btn btn-ghost btn-sm">Manage</Link>
          </div>

          <div className="space-y-4">
            {SUBJECT_ORDER.map((subject) => {
              const a = chapters.availability.find((x) => x.subject === subject)!;
              return (
                <div key={subject}>
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      <SubjectDot subject={subject} /> {subject}
                    </span>
                    <span className="text-xs muted tabular">
                      {a.selectedUnits}/{a.availableUnits} selected · {a.selectedQuestions} PYQs
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <Progress value={a.selectedUnits} max={Math.max(1, a.totalUnits)} tone={a.selectedUnits ? "brand" : "warn"} />
                  </div>
                  <div className="mt-1 flex justify-between text-[11px] muted">
                    <span>{a.availableUnits} of {a.totalUnits} units uploaded</span>
                    <span>{a.mcq} MCQ · {a.numerical} numerical available</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-5 rounded-xl border p-3.5" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 text-sm font-semibold">
                  <Icon name="calendar" size={15} /> Sunday Full-Length Mock
                </p>
                <p className="mt-0.5 text-xs muted">
                  Next session: {formatDate(sunday)} · 75 Q · 300 marks · 3 hours
                </p>
              </div>
              <span className={readiness.ready ? "badge badge-success" : "badge badge-warn"}>
                {readiness.ready ? "Ready" : "Shortage"}
              </span>
            </div>
            {!readiness.ready && readiness.missing.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {readiness.missing.map((m) => (
                  <span key={m.subject} className="badge badge-warn">
                    {m.subject}: {m.mcqShort > 0 ? `${m.mcqShort} MCQ` : ""}
                    {m.mcqShort > 0 && m.numShort > 0 ? " + " : ""}
                    {m.numShort > 0 ? `${m.numShort} numerical` : ""} short
                  </span>
                ))}
              </div>
            )}
            <Link href="/mock" className="btn btn-secondary btn-sm mt-3 w-full">
              Open mock console <Icon name="arrowRight" size={13} />
            </Link>
          </div>
        </section>

        <section className="card p-5 lg:col-span-2">
          <div className="mb-1 flex items-center justify-between">
            <div>
              <h2 className="font-semibold">Weekly score progression</h2>
              <p className="text-xs muted">Average % of maximum, last 8 weeks</p>
            </div>
          </div>
          {weekly.empty ? (
            <div className="grid h-[220px] place-items-center text-center text-sm muted">
              <div>
                <Icon name="chart" size={26} className="mx-auto mb-2 opacity-50" />
                Your first mock will start this chart.
              </div>
            </div>
          ) : (
            <LineChart
              labels={weekly.labels}
              series={[{ label: "Score %", data: weekly.scores, color: "#4f46e5" }]}
              yMax={100}
              yLabel="%"
              height={220}
            />
          )}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Weakest chapters</h2>
            <span className="badge badge-danger">Focus</span>
          </div>
          {weakest.length === 0 ? (
            <p className="text-sm muted">Chapter accuracy appears after your first mock attempt.</p>
          ) : (
            <ul className="space-y-2.5">
              {weakest.map((c) => (
                <li key={`${c.subject}-${c.chapter}`} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{c.chapter}</p>
                    <p className="text-[11px] muted">{c.subject} · {c.attempts} attempted</p>
                  </div>
                  <span className="badge badge-danger tabular">{c.accuracy}%</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Strongest chapters</h2>
            <span className="badge badge-success">Hold</span>
          </div>
          {strongest.length === 0 ? (
            <p className="text-sm muted">Keep attempting mocks to reveal your strengths.</p>
          ) : (
            <ul className="space-y-2.5">
              {strongest.map((c) => (
                <li key={`${c.subject}-${c.chapter}`} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{c.chapter}</p>
                    <p className="text-[11px] muted">{c.subject} · {c.attempts} attempted</p>
                  </div>
                  <span className="badge badge-success tabular">{c.accuracy}%</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Recent activity</h2>
            <Link href="/activity" className="btn btn-ghost btn-sm">
              See all <Icon name="arrowRight" size={13} />
            </Link>
          </div>
          {loadingData ? (
            <div className="flex items-center gap-2 text-sm muted"><Spinner size={14} /> Loading…</div>
          ) : attempts.length === 0 && papers.length === 0 ? (
            <p className="text-sm muted">Nothing yet — generate a paper or attempt a mock.</p>
          ) : (
            <ul className="space-y-2.5">
              {attempts.slice(0, 3).map((a) => (
                <li key={a.id} className="flex items-center gap-1">
                  <Link href={`/mock/report/${a.id}`} className="flex min-w-0 flex-1 items-center justify-between gap-2 text-sm hover:underline">
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon name="timer" size={14} className="shrink-0 opacity-60" />
                      <span className="truncate">{a.title}</span>
                    </span>
                    <span className="shrink-0 text-xs tabular muted">{a.total_marks}/{a.max_marks}</span>
                  </Link>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm shrink-0 px-1.5"
                    title="Delete this attempt"
                    aria-label={`Delete ${a.title}`}
                    onClick={() => {
                      setDeleteError(null);
                      setPendingDelete({ kind: "mock", id: a.id, title: a.title });
                    }}
                  >
                    <Icon name="trash" size={13} style={{ color: "var(--danger)" }} />
                  </button>
                </li>
              ))}
              {papers.slice(0, 3).map((p) => (
                <li key={p.id} className="flex items-center gap-1">
                  <Link href={`/paper/${p.id}`} className="flex min-w-0 flex-1 items-center justify-between gap-2 text-sm hover:underline">
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon name="file" size={14} className="shrink-0 opacity-60" />
                      <span className="truncate">{p.title}</span>
                    </span>
                    <span className="shrink-0 text-xs muted">{relativeTime(p.created_at)}</span>
                  </Link>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm shrink-0 px-1.5"
                    title="Delete this paper"
                    aria-label={`Delete ${p.title}`}
                    onClick={() => {
                      setDeleteError(null);
                      setPendingDelete({ kind: "paper", id: p.id, title: p.title });
                    }}
                  >
                    <Icon name="trash" size={13} style={{ color: "var(--danger)" }} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <ConfirmModal
        open={pendingDelete !== null}
        onClose={() => {
          if (deleting) return;
          setPendingDelete(null);
          setDeleteError(null);
        }}
        title={pendingDelete?.kind === "mock" ? "Delete this attempt?" : "Delete this paper?"}
        description={
          pendingDelete?.kind === "mock"
            ? `"${pendingDelete.title}" and its report will be removed from your history.`
            : `"${pendingDelete?.title ?? ""}" will be removed from your history. The questions stay in the bank.`
        }
        confirmLabel={pendingDelete?.kind === "mock" ? "Delete attempt" : "Delete paper"}
        tone="danger"
        loading={deleting}
        onConfirm={confirmDelete}
      >
        {deleteError ? (
          <p
            className="rounded-lg px-2.5 py-2 text-xs"
            style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
          >
            {deleteError}
          </p>
        ) : null}
      </ConfirmModal>

      {attempts.length === 0 && papers.length === 0 && chapters.effectiveSelected.length > 0 && (
        <EmptyState
          icon="sparkles"
          title="Ready when you are"
          description="Your chapters are selected and every question in them is ready. Start with a 20-question revision paper."
          action={
            <Link href="/generate" className="btn btn-primary btn-sm">
              Build my first paper <Icon name="arrowRight" size={14} />
            </Link>
          }
        />
      )}
    </div>
  );
}
