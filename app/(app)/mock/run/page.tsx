"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { MathText } from "@/components/math-text";
import { elapsedSeconds, paletteStatus, PALETTE, remainingSeconds, type PaletteStatus } from "@/lib/mock";
import { summarizeAttempt } from "@/lib/scoring";
import { MARKING, type MockState, type Question } from "@/lib/types";
import { SUBJECT_ORDER } from "@/lib/syllabus";
import { cn, formatClock, uid } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { ConfirmModal, EmptyState, Modal, Spinner } from "@/components/ui";

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

export default function MockRunPage() {
  const router = useRouter();
  const { store, loading: authLoading } = useAuth();

  const [state, setState] = useState<MockState | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedRef = useRef<string>("");

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const active = await store.getActiveMock();
        if (cancelled) return;
        setState(active);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not restore the mock.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, store]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const remaining = state ? remainingSeconds(state, now) : 0;
  const currentIndex = state?.current_index ?? 0;
  const current = state?.questions[currentIndex];

  const persist = useCallback(
    async (next: MockState) => {
      setSaving(true);
      try {
        const stamped = { ...next, updated_at: new Date().toISOString() };
        await store.saveActiveMock(stamped);
        setSavedAt(Date.now());
      } catch (e) {
        setError(e instanceof Error ? e.message : "Autosave failed.");
      } finally {
        setSaving(false);
      }
    },
    [store],
  );

  // Debounced autosave whenever the attempt data changes.
  useEffect(() => {
    if (!state) return;
    const snapshot = JSON.stringify({
      a: state.answers,
      m: state.marked,
      v: state.visited,
      i: state.current_index,
    });
    if (snapshot === lastSavedRef.current) return;
    lastSavedRef.current = snapshot;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void persist(state), 1400);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [state, persist]);

  // Flush on tab close.
  useEffect(() => {
    const handler = () => {
      if (state && !submittingRef.current) {
        try {
          void store.saveActiveMock({ ...state, updated_at: new Date().toISOString() });
        } catch {
          /* ignore */
        }
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [state, store]);

  const update = useCallback((patch: Partial<MockState>) => {
    setState((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const goto = useCallback(
    (index: number) => {
      setState((prev) => {
        if (!prev) return prev;
        const bounded = Math.max(0, Math.min(prev.questions.length - 1, index));
        const q = prev.questions[bounded];
        return {
          ...prev,
          current_index: bounded,
          visited: q ? { ...prev.visited, [q.id]: true } : prev.visited,
        };
      });
      setPaletteOpen(false);
    },
    [],
  );

  // Mark the first question visited on load.
  useEffect(() => {
    if (!state) return;
    const q = state.questions[state.current_index];
    if (q && !state.visited?.[q.id]) {
      setState((prev) =>
        prev ? { ...prev, visited: { ...prev.visited, [q.id]: true } } : prev,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.id]);

  const submit = useCallback(
    async (auto = false) => {
      if (!state || submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);
      try {
        const summary = summarizeAttempt(state.questions, state.answers, state.marking_pattern, state.is_partial);
        const attempt = await store.saveAttempt({
          id: uid(),
          title: state.title,
          is_partial: state.is_partial,
          total_marks: summary.total_marks,
          max_marks: summary.max_marks,
          correct: summary.correct,
          incorrect: summary.incorrect,
          unattempted: summary.unattempted,
          accuracy: summary.accuracy,
          time_spent_sec: Math.min(state.duration_sec, elapsedSeconds(state)),
          subject_scores: summary.subject_scores,
          question_results: summary.question_results,
          question_sig: state.question_sig ?? null,
          created_at: new Date().toISOString(),
        });
        await store.clearActiveMock();
        router.replace(`/mock/report/${attempt.id}?submitted=${auto ? "auto" : "manual"}`);
      } catch (e) {
        submittingRef.current = false;
        setSubmitting(false);
        setError(e instanceof Error ? e.message : "Could not submit the test.");
      }
    },
    [state, store, router],
  );

  // Auto-submit when the clock runs out.
  useEffect(() => {
    if (!state || remaining > 0 || submittingRef.current) return;
    void submit(true);
  }, [remaining, state, submit]);

  const stats = useMemo(() => {
    if (!state) return { answered: 0, marked: 0, notVisited: 0 };
    let answered = 0;
    let marked = 0;
    let notVisited = 0;
    for (const q of state.questions) {
      const status = paletteStatus(q.id, state);
      if (status === "answered" || status === "answeredMarked") answered += 1;
      if (status === "marked" || status === "answeredMarked") marked += 1;
      if (status === "notVisited") notVisited += 1;
    }
    return { answered, marked, notVisited };
  }, [state]);

  if (authLoading || loading) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <div className="flex items-center gap-2 text-sm muted"><Spinner size={16} /> Restoring your test…</div>
      </div>
    );
  }

  if (!state) {
    return (
      <EmptyState
        icon="timer"
        title="No active mock test"
        description="Launch a full-length or partial CBT from the mock console to start a timed attempt."
        action={<Link href="/mock" className="btn btn-primary btn-sm">Open mock console</Link>}
      />
    );
  }

  const marking = MARKING[state.marking_pattern];
  const subject = current?.subject ?? "Physics";
  const subjectQuestions = state.questions
    .map((q, idx) => ({ q, idx }))
    .filter((x) => x.q.subject === subject);
  const answer = current ? state.answers[current.id] : null;
  const isMarked = current ? Boolean(state.marked[current.id]) : false;
  const danger = remaining <= 15 * 60;

  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-x-hidden pt-[env(safe-area-inset-top)]" style={{ backgroundColor: "var(--bg)" }}>
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:px-5" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-600 text-white">
            <Icon name="timer" size={16} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{state.title}</p>
            <p className="truncate text-[11px] muted">
              {state.questions.length} Q · {state.is_partial ? "Partial syllabus" : "Full syllabus"} ·{" "}
              {marking.label}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div
            className="rounded-lg border px-2.5 py-1 text-center sm:px-3 sm:py-1.5"
            style={{
              borderColor: danger ? "var(--danger)" : "var(--border)",
              backgroundColor: danger ? "var(--danger-soft)" : "var(--surface-2)",
            }}
          >
            <p className="text-[9px] font-bold uppercase tracking-wider muted">Time left</p>
            <p className="font-mono text-sm font-bold tabular sm:text-base" style={{ color: danger ? "var(--danger)" : "var(--fg)" }}>
              {formatClock(remaining)}
            </p>
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => setConfirmSubmit(true)} disabled={submitting}>
            <Icon name="check" size={14} /> Submit
          </button>
          <Link href="/mock" className="btn btn-ghost btn-sm p-2" title="Exit — progress is saved" aria-label="Exit mock">
            <Icon name="x" size={16} />
          </Link>
        </div>
      </header>

      {error && (
        <div className="border-b px-4 py-2 text-xs" style={{ borderColor: "var(--danger)", backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
          {error}
        </div>
      )}

      {/* Subject tabs */}
      <div className="flex items-center gap-2 border-b px-3 py-1.5 sm:px-5" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scrollbar-thin">
          {SUBJECT_ORDER.map((s) => {
            const items = state.questions.map((q, idx) => ({ q, idx })).filter((x) => x.q.subject === s);
            if (!items.length) return null;
            const active = s === subject;
            return (
              <button
                key={s}
                onClick={() => goto(items[0].idx)}
                className="shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3"
                style={{
                  backgroundColor: active ? "var(--primary-soft)" : "transparent",
                  color: active ? "var(--primary)" : "var(--muted)",
                }}
              >
                {s}
                <span className="ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] tabular" style={{ backgroundColor: "var(--surface-3)" }}>
                  {items.length}
                </span>
              </button>
            );
          })}
        </div>
        <span className="hidden shrink-0 text-[11px] muted sm:inline">
          {saving ? "Saving…" : savedAt ? "Saved" : "Autosave on"}
        </span>
        <button className="btn btn-secondary btn-sm shrink-0 lg:hidden" onClick={() => setPaletteOpen(true)}>
          <Icon name="grid" size={14} /> Palette
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Question area */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
            <div className="wm mx-auto w-full max-w-3xl px-4 py-4 sm:px-6 sm:py-5">
              {current && (
                <>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="badge badge-primary">Question {currentIndex + 1} of {state.questions.length}</span>
                    <span className="badge">{current.type === "MCQ" ? "MCQ" : "Numerical"}</span>
                    <span className="badge">{current.subject}</span>
                    <span className="badge max-w-full truncate">{current.chapter}</span>
                    <span className="badge" style={{ color: "var(--success)" }}>
                      +{current.type === "MCQ" ? marking.mcqCorrect : marking.numericalCorrect}
                    </span>
                    {(current.type === "MCQ" ? marking.mcqWrong : marking.numericalWrong) !== 0 && (
                      <span className="badge" style={{ color: "var(--danger)" }}>
                        {current.type === "MCQ" ? marking.mcqWrong : marking.numericalWrong}
                      </span>
                    )}
                    {isMarked && <span className="badge badge-primary"><Icon name="bookmark" size={10} /> Marked</span>}
                  </div>

                  <div className="mt-4 text-[15px] leading-relaxed sm:text-base">
                    <MathText text={current.statement_latex} as="div" />
                  </div>

                  {current.diagram_urls.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {current.diagram_urls.map((url) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={url} src={url} alt="Diagram" className="max-h-64 max-w-full rounded-lg border bg-white p-1 object-contain" />
                      ))}
                    </div>
                  )}

                  <div className="mt-5">
                    {current.type === "MCQ" ? (
                      <div className="space-y-2">
                        {OPTION_KEYS.map((key) => {
                          const text = current.options_json?.[key];
                          if (!text) return null;
                          const selected = answer === key;
                          return (
                            <button
                              key={key}
                              onClick={() => update({ answers: { ...state.answers, [current.id]: selected ? null : key } })}
                              className="flex min-h-[48px] w-full min-w-0 touch-manipulation items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-sm transition-colors"
                              style={{
                                borderColor: selected ? "var(--primary)" : "var(--border)",
                                backgroundColor: selected ? "var(--primary-soft)" : "var(--surface)",
                              }}
                            >
                              <span
                                className="grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-bold"
                                style={{
                                  borderColor: selected ? "var(--primary)" : "var(--border-strong)",
                                  backgroundColor: selected ? "var(--primary)" : "transparent",
                                  color: selected ? "var(--primary-fg)" : "var(--fg-soft)",
                                }}
                              >
                                {key}
                              </span>
                              <span className="min-w-0 flex-1 overflow-x-auto py-0.5 pt-1 scrollbar-none">
                                <MathText text={text} />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="max-w-xs">
                        <label className="label" htmlFor="numeric-answer">Your answer (numerical value)</label>
                        <input
                          id="numeric-answer"
                          className="input font-mono text-base sm:text-lg"
                          inputMode="decimal"
                          placeholder="e.g. 42"
                          value={answer ?? ""}
                          onChange={(e) => update({ answers: { ...state.answers, [current.id]: e.target.value } })}
                        />
                        <p className="mt-1.5 text-[11px] muted">
                          Enter the value as per NTA instructions (nearest integer).
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {current && (
            <div
              className="shrink-0 border-t px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:px-6"
              style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}
            >
              <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    className="btn btn-secondary btn-sm min-h-[38px]"
                    onClick={() => update({ marked: { ...state.marked, [current.id]: !isMarked } })}
                  >
                    <Icon name="bookmark" size={14} />
                    <span className="sm:hidden">{isMarked ? "Unmark" : "Review"}</span>
                    <span className="hidden sm:inline">{isMarked ? "Unmark" : "Mark for review"}</span>
                  </button>
                  <button
                    className="btn btn-ghost btn-sm min-h-[38px]"
                    onClick={() => update({ answers: { ...state.answers, [current.id]: null } })}
                  >
                    Clear
                  </button>
                </div>
                <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
                  <button className="btn btn-secondary btn-sm min-h-[38px]" onClick={() => goto(currentIndex - 1)} disabled={currentIndex === 0}>
                    <Icon name="arrowLeft" size={14} /> Prev
                  </button>
                  <button
                    className="btn btn-primary btn-sm min-h-[38px]"
                    onClick={() => goto(Math.min(state.questions.length - 1, currentIndex + 1))}
                  >
                    Save & Next <Icon name="arrowRight" size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Palette */}
        <aside className="hidden w-[300px] shrink-0 flex-col overflow-y-auto border-l p-3 scrollbar-thin lg:flex" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
          <PalettePanel state={state} currentIndex={currentIndex} goto={goto} stats={stats} />
        </aside>
      </div>

      {/* Mobile palette drawer */}
      <Modal open={paletteOpen} onClose={() => setPaletteOpen(false)} title="Question palette" size="lg">
        <PalettePanel state={state} currentIndex={currentIndex} goto={goto} stats={stats} />
      </Modal>

      <ConfirmModal
        open={confirmSubmit}
        onClose={() => setConfirmSubmit(false)}
        title="Submit the test?"
        description="Once submitted you cannot change your answers."
        confirmLabel={submitting ? "Submitting…" : "Submit test"}
        loading={submitting}
        onConfirm={() => submit(false)}
      >
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg p-2" style={{ backgroundColor: "var(--success-soft)" }}>
            <p className="text-lg font-bold" style={{ color: "var(--success)" }}>{stats.answered}</p>
            <p className="text-[10px] muted">Answered</p>
          </div>
          <div className="rounded-lg p-2" style={{ backgroundColor: "var(--warn-soft)" }}>
            <p className="text-lg font-bold" style={{ color: "var(--warn)" }}>{stats.marked}</p>
            <p className="text-[10px] muted">Marked</p>
          </div>
          <div className="rounded-lg p-2" style={{ backgroundColor: "var(--surface-2)" }}>
            <p className="text-lg font-bold">{state.questions.length - stats.answered}</p>
            <p className="text-[10px] muted">Not answered</p>
          </div>
        </div>
        <p className="mt-3 text-xs muted">
          Time remaining: <strong className="tabular">{formatClock(remaining)}</strong>. Unattempted questions
          score zero.
        </p>
      </ConfirmModal>
    </div>
  );
}

function PalettePanel({
  state,
  currentIndex,
  goto,
  stats,
}: {
  state: MockState;
  currentIndex: number;
  goto: (index: number) => void;
  stats: { answered: number; marked: number; notVisited: number };
}) {
  const legend: PaletteStatus[] = ["notVisited", "notAnswered", "answered", "marked", "answeredMarked"];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border p-2.5" style={{ borderColor: "var(--border)" }}>
        <p className="text-[10px] font-bold uppercase tracking-wider muted">Candidate</p>
        <p className="text-xs font-semibold">{state.is_partial ? "Partial Syllabus CBT" : "Full-Length Mock"}</p>
        <div className="mt-2 grid grid-cols-3 gap-1 text-center">
          <div><p className="text-sm font-bold tabular" style={{ color: "var(--success)" }}>{stats.answered}</p><p className="text-[9px] muted">Answered</p></div>
          <div><p className="text-sm font-bold tabular" style={{ color: "var(--danger)" }}>{state.questions.length - stats.answered - stats.notVisited}</p><p className="text-[9px] muted">Not answered</p></div>
          <div><p className="text-sm font-bold tabular muted">{stats.notVisited}</p><p className="text-[9px] muted">Not visited</p></div>
        </div>
      </div>

      <div className="space-y-1.5">
        {legend.map((key) => {
          const p = PALETTE[key];
          return (
            <div key={key} className="flex items-center gap-2 text-[11px]">
              <span
                className="grid h-4 w-4 shrink-0 place-items-center rounded text-[9px] font-bold"
                style={{ backgroundColor: p.color, color: p.text, border: `1px solid ${p.ring}` }}
              >
                {key === "answeredMarked" ? "✓" : ""}
              </span>
              <span className="muted">{p.label}</span>
            </div>
          );
        })}
      </div>

      {SUBJECT_ORDER.map((subject) => {
        const items = state.questions.map((q, idx) => ({ q, idx })).filter((x) => x.q.subject === subject);
        if (!items.length) return null;
        return (
          <div key={subject}>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider muted">{subject}</p>
            <div className="grid grid-cols-5 gap-1.5">
              {items.map(({ q, idx }) => {
                const status = paletteStatus(q.id, state);
                const p = PALETTE[status];
                const isCurrent = idx === currentIndex;
                return (
                  <button
                    key={q.id}
                    onClick={() => goto(idx)}
                    title={`Q${idx + 1} · ${p.label}`}
                    className={cn("relative grid h-8 place-items-center rounded-md text-[11px] font-bold tabular transition-transform hover:scale-105")}
                    style={{
                      backgroundColor: p.color,
                      color: p.text,
                      border: `1.5px solid ${p.ring}`,
                      outline: isCurrent ? "2px solid var(--fg)" : "none",
                      outlineOffset: 1,
                    }}
                  >
                    {idx + 1}
                    {status === "answeredMarked" && (
                      <span className="absolute -right-0.5 -top-0.5 grid h-3 w-3 place-items-center rounded-full bg-emerald-500 text-[7px] text-white">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}

      <p className="text-[10px] leading-relaxed muted">
        Progress is saved automatically. You can close the tab and resume from the dashboard.
      </p>
    </div>
  );
}
