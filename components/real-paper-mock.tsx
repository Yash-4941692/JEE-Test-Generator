"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  fetchQuestionsByIds,
  fetchRealPapers,
  selectRealPaper,
  type RealPaperCatalogue,
  type RealPaperSummary,
} from "@/lib/data";
import { createMockState } from "@/lib/mock";
import { MOCK_STRUCTURE } from "@/lib/generator";
import {
  findMatchingActiveRealMock,
  findSavedRealAttempt,
  findSavedRealPaper,
} from "@/lib/real-paper-match";
import {
  SUBJECTS,
  type GeneratedPaper,
  type MarkingPattern,
  type MockAttempt,
  type MockState,
} from "@/lib/types";
import { uid } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { Notice, SectionHeader, Spinner } from "@/components/ui";

const SESSION_LABEL: Record<string, string> = {
  "Session 1": "January session",
  "Session 2": "April session",
};

function sessionLabel(session: string): string {
  return SESSION_LABEL[session] ?? session;
}

function formatDuration(seconds: number): string {
  const totalMins = Math.round(seconds / 60);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours === 0) return `${mins} min`;
  if (mins === 0) return `${hours}-hour`;
  return `${hours} hr ${mins} min`;
}

/**
 * Real date-and-shift papers from JEE Main 2025 and 2026 only.
 *
 * Dates are ordered by how many questions the bank holds (most first), and
 * never mixed across dates. A date becomes available once it holds at least
 * 25 questions, and becomes a full 75-question replica once all 75 are held.
 *
 * Works both for sitting a timed CBT mock (`/mock/run`) and for opening the
 * paper to export Question Paper, Answer Key, and Detailed Solutions PDFs
 * (`/paper/[id]`).
 */
export function RealPaperMock({
  marking,
  primaryAction = "mock",
  activeMockId,
}: {
  marking: MarkingPattern;
  primaryAction?: "mock" | "paper";
  activeMockId?: string | null;
}) {
  const router = useRouter();
  const { store, loading: authLoading } = useAuth();

  const [catalogue, setCatalogue] = useState<RealPaperCatalogue | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [year, setYear] = useState<"all" | number>("all");
  const [session, setSession] = useState<"all" | string>("all");
  const [key, setKey] = useState<string | null>(null);
  const [launching, setLaunching] = useState<"mock" | "paper" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedPapers, setSavedPapers] = useState<GeneratedPaper[]>([]);
  const [savedAttempts, setSavedAttempts] = useState<MockAttempt[]>([]);
  const [activeMock, setActiveMock] = useState<MockState | null>(null);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    Promise.all([
      store.listPapers().catch(() => [] as GeneratedPaper[]),
      store.listAttempts().catch(() => [] as MockAttempt[]),
      store.getActiveMock().catch(() => null),
    ]).then(([papers, attempts, active]) => {
      if (cancelled) return;
      setSavedPapers(papers);
      setSavedAttempts(attempts);
      setActiveMock(active);
    });
    return () => {
      cancelled = true;
    };
  }, [authLoading, store, activeMockId]);

  useEffect(() => {
    let cancelled = false;
    fetchRealPapers()
      .then((payload) => {
        if (cancelled) return;
        setCatalogue(payload);
        const initial = payload.fullest ?? payload.papers[0] ?? null;
        if (initial) {
          setKey(initial.key);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "Could not read the paper list.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const years = useMemo(() => {
    const list = [...new Set((catalogue?.papers ?? []).map((paper) => paper.year))];
    return list.sort((a, b) => b - a);
  }, [catalogue]);

  const sessions = useMemo(() => {
    const filtered = (catalogue?.papers ?? []).filter((p) => year === "all" || p.year === year);
    const list = [...new Set(filtered.map((p) => p.session))];
    return list.sort((a, b) => a.localeCompare(b));
  }, [catalogue, year]);

  // API returns papers already sorted by total descending (most questions first).
  const options = useMemo(
    () =>
      (catalogue?.papers ?? []).filter(
        (paper) => (year === "all" || paper.year === year) && (session === "all" || paper.session === session),
      ),
    [catalogue, year, session],
  );

  const selected: RealPaperSummary | null = options.find((paper) => paper.key === key) ?? options[0] ?? null;
  const savedPaper = useMemo(
    () => (selected ? findSavedRealPaper(savedPapers, selected.label, selected.total) : null),
    [savedPapers, selected],
  );
  const matchingActiveMock = useMemo(
    () => (selected ? findMatchingActiveRealMock(activeMock, selected.label) : null),
    [activeMock, selected],
  );
  const savedAttempt = useMemo(
    () => (selected ? findSavedRealAttempt(savedAttempts, selected.label) : null),
    [savedAttempts, selected],
  );

  const minQuestions = catalogue?.minQuestions ?? 25;
  const availableCount = useMemo(
    () => (catalogue?.papers ?? []).filter((paper) => paper.available).length,
    [catalogue],
  );
  const completeCount = useMemo(
    () => (catalogue?.papers ?? []).filter((paper) => paper.complete).length,
    [catalogue],
  );

  function chooseYear(next: "all" | number) {
    setYear(next);
    const pool = (catalogue?.papers ?? []).filter((p) => next === "all" || p.year === next);
    const nextSessions = [...new Set(pool.map((p) => p.session))];
    const keepSession = session === "all" || nextSessions.includes(session) ? session : "all";
    setSession(keepSession);
    const matching = pool.filter((p) => keepSession === "all" || p.session === keepSession);
    const first = matching.find((p) => p.available) ?? matching[0] ?? null;
    setKey(first?.key ?? null);
  }

  function chooseSession(next: "all" | string) {
    setSession(next);
    const matching = (catalogue?.papers ?? []).filter(
      (p) => (year === "all" || p.year === year) && (next === "all" || p.session === next),
    );
    const first = matching.find((p) => p.available) ?? matching[0] ?? null;
    setKey(first?.key ?? null);
  }

  async function start(forceNew = false) {
    if (!selected || !selected.available) return;
    setLaunching("mock");
    setError(null);
    try {
      if (!forceNew) {
        const liveActive =
          matchingActiveMock ??
          findMatchingActiveRealMock(await store.getActiveMock().catch(() => null), selected.label);
        if (liveActive) {
          router.push("/mock/run");
          return;
        }
        const liveAttempt =
          savedAttempt ??
          findSavedRealAttempt(await store.listAttempts().catch(() => []), selected.label);
        if (liveAttempt) {
          router.push(`/mock/report/${liveAttempt.id}`);
          return;
        }
      }

      const built = await selectRealPaper(selected.key);
      if (!built.ids.length) {
        setError("The bank cannot build this paper yet.");
        return;
      }
      const full = await fetchQuestionsByIds(built.ids, built.sig);
      const ordered = built.ids
        .map((id) => full.find((q) => q.id === id))
        .filter((q): q is NonNullable<typeof q> => Boolean(q));
      const isPartial = !built.complete || ordered.length < MOCK_STRUCTURE.questionsTotal;

      const state: MockState = createMockState({
        title: built.complete
          ? `JEE Main ${selected.label} · full replica`
          : `JEE Main ${selected.label} · ${ordered.length}/75 real questions`,
        questions: ordered,
        markingPattern: marking,
        isPartial,
        durationSec: built.durationSec,
        questionSig: built.sig,
      });
      await store.saveActiveMock(state);
      router.push("/mock/run");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start that paper.");
    } finally {
      setLaunching(null);
    }
  }

  async function openAsPaper() {
    if (!selected || !selected.available) return;
    setLaunching("paper");
    setError(null);
    try {
      const existing =
        savedPaper ??
        findSavedRealPaper(
          await store.listPapers().catch(() => [] as GeneratedPaper[]),
          selected.label,
          selected.total,
        );
      if (existing) {
        router.push(`/paper/${existing.id}`);
        return;
      }

      const built = await selectRealPaper(selected.key);
      if (!built.ids.length) {
        setError("The bank cannot build this paper yet.");
        return;
      }
      const paper = await store.savePaper({
        id: uid(),
        title: built.complete
          ? `JEE Main ${selected.label}`
          : `JEE Main ${selected.label} · ${built.total}/75`,
        mode: "real_paper",
        subject_scope: `${sessionLabel(selected.session)} · PCM`,
        question_ids: built.ids,
        question_sig: built.sig,
        created_at: new Date().toISOString(),
      });
      router.push(`/paper/${paper.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open that paper.");
    } finally {
      setLaunching(null);
    }
  }

  const completeOptions = useMemo(() => options.filter((paper) => paper.complete), [options]);
  const partialOptions = useMemo(() => options.filter((paper) => !paper.complete), [options]);

  const fullest = catalogue?.fullest ?? null;
  const heldPct = selected ? Math.round((selected.total / MOCK_STRUCTURE.questionsTotal) * 100) : 0;
  const estimatedDurationSec = selected ? Math.round((selected.total * MOCK_STRUCTURE.durationSec) / MOCK_STRUCTURE.questionsTotal) : 0;

  return (
    <section id="real-papers" className="card p-5">
      <SectionHeader
        title="Real date & shift papers (2025–2026)"
        subtitle={`Full 75/75 replicas are ordered by date & shift; incomplete dates follow by most questions first — no mixing across dates. Minimum ${minQuestions} questions to sit a date.`}
      />

      {loadError && (
        <div className="mt-4">
          <Notice tone="danger" icon="alert" title="Could not read the paper list">
            {loadError}
          </Notice>
        </div>
      )}

      {!catalogue && !loadError && (
        <div className="mt-4 flex items-center gap-2 text-sm muted">
          <Spinner size={15} /> Reading the date-wise bank…
        </div>
      )}

      {catalogue && !catalogue.papers.length && (
        <p className="mt-4 text-sm muted">No 2025 or 2026 paper has a readable date yet.</p>
      )}

      {catalogue && catalogue.papers.length > 0 && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs muted">
            <span>
              <strong>{availableCount}</strong> of {catalogue.papers.length} dates ready (≥ {minQuestions} Q)
            </span>
            <span>·</span>
            <span>
              <strong>{completeCount}</strong> full 75/75 replica{completeCount === 1 ? "" : "s"}
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="block min-w-0">
              <span className="label">Year</span>
              <select
                className="select min-w-0 max-w-full"
                value={year === "all" ? "all" : String(year)}
                onChange={(e) => chooseYear(e.target.value === "all" ? "all" : Number(e.target.value))}
              >
                <option value="all">All (2025–2026)</option>
                {years.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label className="block min-w-0">
              <span className="label">Session</span>
              <select
                className="select min-w-0 max-w-full"
                value={session}
                onChange={(e) => chooseSession(e.target.value)}
              >
                <option value="all">All sessions</option>
                {sessions.map((option) => (
                  <option key={option} value={option}>
                    {sessionLabel(option)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block min-w-0">
              <span className="label">
                {completeCount > 0 ? "Date & shift (replicas by date & shift)" : "Date & shift (most questions first)"}
              </span>
              <select className="select min-w-0 max-w-full" value={selected?.key ?? ""} onChange={(e) => setKey(e.target.value)}>
                {completeOptions.length > 0 ? (
                  <>
                    <optgroup label="Full 75/75 replicas (by date & shift)">
                      {completeOptions.map((paper) => (
                        <option key={paper.key} value={paper.key}>
                          {paper.label} — {paper.total}/75 (Full replica)
                        </option>
                      ))}
                    </optgroup>
                    {partialOptions.length > 0 && (
                      <optgroup label="Incomplete dates (most questions first)">
                        {partialOptions.map((paper) => (
                          <option key={paper.key} value={paper.key}>
                            {paper.label} — {paper.total}/75
                            {!paper.available ? ` (under ${minQuestions})` : ""}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </>
                ) : (
                  options.map((paper) => (
                    <option key={paper.key} value={paper.key}>
                      {paper.label} — {paper.total}/75
                      {!paper.available ? ` (under ${minQuestions})` : ""}
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          {selected && (
            <div className="mt-4 rounded-xl border px-3.5 py-3" style={{ borderColor: "var(--border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">
                  {selected.label} · {sessionLabel(selected.session)}
                </p>
                <span className={selected.complete ? "badge badge-success" : "badge badge-warn"}>
                  {selected.complete
                    ? "Full replica · 75/75"
                    : selected.available
                      ? `${selected.total}/75 in bank`
                      : `${selected.total}/75 · needs ${minQuestions}+`}
                </span>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--surface-2)" }}>
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${heldPct}%`,
                    backgroundColor: selected.complete ? "var(--success)" : "var(--primary)",
                  }}
                />
              </div>

              <div className="mt-2 flex flex-wrap gap-3 text-[11px] muted">
                {SUBJECTS.map((subject) => (
                  <span key={subject}>
                    {subject}: <strong>{selected.counts[subject]?.total ?? 0}</strong>/25
                  </span>
                ))}
              </div>

              <p className="mt-2 text-xs muted">
                {selected.complete
                  ? primaryAction === "paper"
                    ? `All ${MOCK_STRUCTURE.questionsTotal} questions of this shift are in the bank. Open this exact JEE Main paper to view or export Question Paper, Answer Key, and Detailed Solutions PDFs, with no questions from any other date.`
                    : `All ${MOCK_STRUCTURE.questionsTotal} questions of this shift are in the bank. This launches the full replica of that JEE Main paper, with no questions from any other date.`
                  : selected.available
                    ? `${selected.total} of the ${MOCK_STRUCTURE.questionsTotal} questions from this shift are in the bank. This ${primaryAction === "paper" ? "paper" : "mock"} uses only those ${selected.total} real questions — no mixing from other dates. Full replica unlocks once all 75 are in the bank (${selected.missing} left).`
                    : `Only ${selected.total} questions from this shift are in the bank so far. Dates become available at ${minQuestions} questions, and full replica unlocks at 75.`}
              </p>

              {(savedPaper || matchingActiveMock || savedAttempt) && (
                <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                  {savedPaper && (
                    <span className="badge badge-primary">
                      Saved in My Papers · opens existing paper &amp; PDF
                    </span>
                  )}
                  {matchingActiveMock && (
                    <span className="badge badge-info">
                      CBT mock in progress · resumes your attempt
                    </span>
                  )}
                  {!matchingActiveMock && savedAttempt && (
                    <span className="badge badge-success">
                      Attempted ({savedAttempt.total_marks}/{savedAttempt.max_marks}) · opens saved report
                    </span>
                  )}
                </div>
              )}

              {!selected.complete && fullest && fullest.key !== selected.key && (
                <p className="mt-1.5 text-xs muted">
                  Most complete paper right now: <strong>{fullest.label}</strong> ({fullest.total}/75).{" "}
                  <button
                    type="button"
                    className="underline font-medium"
                    onClick={() => {
                      setYear("all");
                      setSession("all");
                      setKey(fullest.key);
                    }}
                  >
                    Select it
                  </button>
                </p>
              )}
            </div>
          )}

          {error && (
            <div className="mt-4">
              <Notice tone="danger" icon="alert" title={primaryAction === "paper" ? "Could not open that paper" : "Could not start that paper"}>
                {error}
              </Notice>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {primaryAction === "paper" ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={launching !== null || !selected || !selected.available}
                  onClick={openAsPaper}
                >
                  {launching === "paper" ? <Spinner size={15} /> : <Icon name="file" size={15} />}
                  {!selected
                    ? "Pick a date"
                    : savedPaper
                      ? `Open Saved Paper & PDF (${savedPaper.question_ids.length} Q)`
                      : selected.complete
                        ? "Open Paper & PDF (75 Q)"
                        : selected.available
                          ? `Open ${selected.total}-Q Paper & PDF`
                          : `Needs ${minQuestions}+ questions`}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={launching !== null || !selected || !selected.available}
                  onClick={() => start(false)}
                >
                  {launching === "mock" ? <Spinner size={15} /> : <Icon name="play" size={15} />}
                  {matchingActiveMock
                    ? "Resume CBT Mock"
                    : savedAttempt
                      ? "Open Saved Report"
                      : "Start CBT Mock"}
                </button>
                {!matchingActiveMock && savedAttempt && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={launching !== null || !selected || !selected.available}
                    onClick={() => start(true)}
                  >
                    Retake fresh
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={launching !== null || !selected || !selected.available}
                  onClick={() => start(false)}
                >
                  {launching === "mock" ? <Spinner size={15} /> : <Icon name="play" size={15} />}
                  {!selected
                    ? "Pick a date"
                    : matchingActiveMock
                      ? "Resume CBT Mock"
                      : savedAttempt
                        ? "Open Saved Report"
                        : selected.complete
                          ? "Start full replica (75 Q)"
                          : selected.available
                            ? `Start ${selected.total}-question mock`
                            : `Needs ${minQuestions}+ questions to start`}
                </button>
                {!matchingActiveMock && savedAttempt && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={launching !== null || !selected || !selected.available}
                    onClick={() => start(true)}
                  >
                    Retake
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={launching !== null || !selected || !selected.available}
                  onClick={openAsPaper}
                >
                  {launching === "paper" ? <Spinner size={15} /> : <Icon name="file" size={15} />}
                  {savedPaper ? "Open Saved Paper & PDF" : "Open Paper & PDF"}
                </button>
              </>
            )}
            {selected && (
              <span className="text-xs muted">
                {primaryAction === "paper"
                  ? `${selected.total} questions · ${selected.total * 4} marks · Question Paper, Answer Key & Solutions PDF`
                  : `${selected.total} questions · ${formatDuration(estimatedDurationSec)} timer · no mixing from other dates`}
              </span>
            )}
          </div>
        </>
      )}

      {catalogue && catalogue.undated > 0 && (
        <p className="mt-3 text-[11px] muted">
          {catalogue.undated} question{catalogue.undated === 1 ? "" : "s"} from 2025–2026 carry no readable date or shift
          and are excluded from real-paper mocks.
        </p>
      )}
    </section>
  );
}
