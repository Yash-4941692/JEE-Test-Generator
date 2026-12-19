"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useChapterData } from "@/lib/use-chapters";
import { fetchQuestionsByIds, fetchYearCounts, selectMockQuestions } from "@/lib/data";
import { yearOptions, type YearCount } from "@/lib/years";
import { YearFilter } from "@/components/year-filter";
import { MOCK_STRUCTURE, mockAvailabilityFromCounts, mockPartialSize } from "@/lib/generator";
import { createMockState, remainingSeconds } from "@/lib/mock";
import { MARKING, type MarkingPattern, type MockAttempt, type MockSetupSubjectAvailability, type MockState, type Subject } from "@/lib/types";
import { SUBJECT_ORDER } from "@/lib/syllabus";
import { formatDate, formatDuration, nextSunday, relativeTime } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { ConfirmModal, EmptyState, Notice, Progress, SectionHeader, Spinner, SubjectDot } from "@/components/ui";
import { cn } from "@/lib/utils";
import { RealPaperMock } from "@/components/real-paper-mock";

export default function MockPage() {
  const router = useRouter();
  const { store, profile, user, loading: authLoading } = useAuth();
  const chapters = useChapterData();

  const [activeMock, setActiveMock] = useState<MockState | null>(null);
  const [attempts, setAttempts] = useState<MockAttempt[]>([]);
  const [yearCounts, setYearCounts] = useState<YearCount[] | null>(null);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmPartial, setConfirmPartial] = useState(false);
  /** null = every year; the picker never leaves this empty. */
  const [years, setYears] = useState<number[] | null>(null);
  const [confirmAbandon, setConfirmAbandon] = useState(false);

  const marking: MarkingPattern = profile?.marking_pattern ?? chapters.marking;

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const [a, list] = await Promise.all([store.getActiveMock(), store.listAttempts()]);
        if (cancelled) return;
        setActiveMock(a);
        setAttempts(list);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store, authLoading, user?.id]);

  // Availability comes from the pre-aggregated chapter/year counts, not from the
  // questions: the setup screen must never download the pool to draw a number on
  // a card. The questions themselves are chosen on the server at launch.
  useEffect(() => {
    if (chapters.loading) return;
    let cancelled = false;
    fetchYearCounts()
      .then((rows) => {
        if (!cancelled) setYearCounts(rows);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not read what is available.");
      });
    return () => {
      cancelled = true;
    };
  }, [chapters.loading, chapters.effectiveSelected.join("|")]);

  /** Years present in the selected chapters, newest first. */
  const mockYears = useMemo(
    () => yearOptions(yearCounts ?? [], chapters.effectiveSelected),
    [yearCounts, chapters.effectiveSelected],
  );

  const availability: MockSetupSubjectAvailability[] = useMemo(
    () => mockAvailabilityFromCounts(yearCounts ?? [], chapters.effectiveSelected, SUBJECT_ORDER, years),
    [yearCounts, chapters.effectiveSelected, years],
  );
  const canFull = availability.length > 0 && availability.every((a) => a.enough);
  const partialCount = canFull ? MOCK_STRUCTURE.questionsTotal : mockPartialSize(availability);

  const activeRemaining = activeMock ? remainingSeconds(activeMock) : 0;

  async function launch(allowPartial: boolean) {
    if (!allowPartial && !canFull) {
      setConfirmPartial(true);
      return;
    }
    setLaunching(true);
    setError(null);
    try {
      // The server picks the 75 and sends back only their ids.
      const built = await selectMockQuestions({
        keys: chapters.effectiveSelected,
        years: years ?? null,
        allowPartial,
      });
      if (!built.ids.length) {
        setError("There are no eligible questions in your selected chapters yet.");
        return;
      }
      const full = await fetchQuestionsByIds(built.ids, built.sig);
      // Preserve NTA subject order.
      const ordered = built.ids
        .map((id) => full.find((f) => f.id === id))
        .filter((q): q is NonNullable<typeof q> => Boolean(q));

      const state = createMockState({
        title: built.isPartial
          ? `Partial Syllabus CBT · ${ordered.length} Q`
          : "Sunday Full-Length Mock · 75 Q",
        questions: ordered,
        markingPattern: marking,
        isPartial: built.isPartial,
        questionSig: built.sig,
      });
      await store.saveActiveMock(state);
      router.push("/mock/run");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the mock.");
    } finally {
      setLaunching(false);
      setConfirmPartial(false);
    }
  }

  async function abandon() {
    await store.clearActiveMock();
    setActiveMock(null);
    setConfirmAbandon(false);
  }

  if (authLoading || chapters.loading || !yearCounts) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm muted">
        <Spinner size={16} /> Checking your Sunday readiness…
      </div>
    );
  }

  const sunday = nextSunday();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Sunday Full-Length Mock</h1>
          <p className="mt-1 text-sm muted">
            Official NTA CBT structure — {MOCK_STRUCTURE.questionsTotal} questions · {MOCK_STRUCTURE.marksTotal} marks · 3 hours ({MOCK_STRUCTURE.mcqPerSubject} MCQ + {MOCK_STRUCTURE.numericalPerSubject} numerical per subject).
          </p>
        </div>
        <a href="#real-papers" className="btn btn-secondary btn-sm">
          <Icon name="file" size={14} /> Real date papers (2025–2026)
        </a>
      </div>

      {activeMock && activeRemaining > 0 && (
        <div className="card border-l-4 p-4" style={{ borderLeftColor: "var(--primary)" }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl" style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}>
                <Icon name="timer" size={19} />
              </span>
              <div>
                <p className="text-sm font-semibold">Resume: {activeMock.title}</p>
                <p className="text-xs muted">
                  {formatDuration(activeRemaining)} left · autosaved {relativeTime(activeMock.updated_at)}
                  {activeMock.is_partial ? " · partial syllabus" : ""}
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button className="btn btn-secondary btn-sm" onClick={() => setConfirmAbandon(true)}>Abandon</button>
              <Link href="/mock/run" className="btn btn-primary btn-sm">
                Resume test <Icon name="arrowRight" size={14} />
              </Link>
            </div>
          </div>
        </div>
      )}

      {error && <Notice tone="danger" icon="alert" title="Could not start the mock">{error}</Notice>}

      <section className="card p-5">
        <SectionHeader
          title="Years in this mock"
          subtitle="Take questions from every year, or switch off the ones you want to keep unused."
        />
        <YearFilter options={mockYears} selected={years} onChange={setYears} />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card min-w-0 p-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold">Paper readiness</h2>
              <p className="text-xs muted">
                Based on your {chapters.effectiveSelected.length} selected chapters · next Sunday session {formatDate(sunday)}
              </p>
            </div>
            <span className={canFull ? "badge badge-success" : "badge badge-warn"}>
              {canFull ? "Full paper available" : "Shortage"}
            </span>
          </div>

          <div className="mt-4 space-y-4">
            {SUBJECT_ORDER.map((subject) => {
              const a = availability.find((x) => x.subject === subject);
              const mcqAvail = a?.mcqAvailable ?? 0;
              const numAvail = a?.numericalAvailable ?? 0;
              const mcqOk = mcqAvail >= MOCK_STRUCTURE.mcqPerSubject;
              const numOk = numAvail >= MOCK_STRUCTURE.numericalPerSubject;
              return (
                <div key={subject}>
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      <SubjectDot subject={subject} /> {subject}
                    </span>
                    <span className="text-xs muted">{a?.chapterCount ?? 0} chapters in scope</span>
                  </div>
                  <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                    <RequirementRow
                      label="MCQ"
                      available={mcqAvail}
                      required={MOCK_STRUCTURE.mcqPerSubject}
                      ok={mcqOk}
                    />
                    <RequirementRow
                      label="Numerical"
                      available={numAvail}
                      required={MOCK_STRUCTURE.numericalPerSubject}
                      ok={numOk}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {!canFull && (
            <div className="mt-5">
              <Notice tone="warn" icon="alert" title="Not enough authentic PYQs for a full 75-question paper">
                Your selected chapters and years don&apos;t contain {MOCK_STRUCTURE.mcqPerSubject} MCQs and{" "}
                {MOCK_STRUCTURE.numericalPerSubject} numericals per subject. The platform will
                <strong> never</strong> pull questions from unselected chapters or invent questions. You can
                either select more chapters (only those marked available) or explicitly opt into a partial
                syllabus CBT.
              </Notice>
              <Link href="/chapters" className="btn btn-secondary btn-sm mt-3">
                <Icon name="book" size={14} /> Select more chapters
              </Link>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4" style={{ borderColor: "var(--border)" }}>
            <button
              className="btn btn-primary"
              disabled={launching || partialCount === 0}
              onClick={() => launch(canFull)}
            >
              {launching ? <Spinner size={15} /> : <Icon name="play" size={15} />}
              {canFull ? "Launch full-length CBT" : "Launch Partial Syllabus CBT"}
            </button>
            {canFull && (
              <span className="text-xs muted">
                {MOCK_STRUCTURE.durationSec / 3600}-hour timer · auto-submit · autosave
              </span>
            )}
          </div>
          {!canFull && partialCount > 0 && (
            <p className="mt-2 text-[11px] muted">
              Partial CBT will contain about {partialCount} questions ({partialCount * 4} marks) taken
              strictly from the chapters you selected.
            </p>
          )}
        </section>

        <aside className="min-w-0 space-y-4">
          <div className="card p-5">
            <h3 className="text-sm font-semibold">Marking scheme</h3>
            <p className="mt-1 text-xs muted">{MARKING[marking].description}</p>
            <div className="mt-3 flex gap-1 rounded-lg border p-1" style={{ borderColor: "var(--border)" }}>
              {(["2025_2026", "pre_2025"] as MarkingPattern[]).map((p) => (
                <button
                  key={p}
                  onClick={() => chapters.setMarkingPattern(p)}
                  className={cn("flex-1 rounded-md px-2 py-1.5 text-[11px] font-semibold")}
                  style={
                    marking === p
                      ? { backgroundColor: "var(--surface)", color: "var(--fg)", boxShadow: "0 1px 2px rgba(0,0,0,.08)" }
                      : { color: "var(--muted)" }
                  }
                >
                  {MARKING[p].label}
                </button>
              ))}
            </div>
          </div>

          <div className="card p-5">
            <h3 className="text-sm font-semibold">Mock history</h3>
            {attempts.length === 0 ? (
              <p className="mt-2 text-xs muted">No attempts yet. Your first mock sets the baseline.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {attempts.slice(0, 5).map((a) => (
                  <li key={a.id}>
                    <Link href={`/mock/report/${a.id}`} className="flex items-center justify-between gap-2 text-sm hover:underline">
                      <span className="truncate">{a.title}</span>
                      <span className="shrink-0 text-xs tabular muted">{a.total_marks}/{a.max_marks}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/performance" className="btn btn-ghost btn-sm mt-2 px-0">View performance →</Link>
          </div>
        </aside>
      </div>

      {!chapters.effectiveSelected.length && (
        <EmptyState
          icon="book"
          title="Select chapters first"
          description="Mock tests are built only from your selected chapters. Pick them to see availability."
          action={<Link href="/chapters" className="btn btn-primary btn-sm">Choose chapters</Link>}
        />
      )}

      <RealPaperMock marking={marking} activeMockId={activeMock?.id ?? null} />

      <ConfirmModal
        open={confirmPartial}
        onClose={() => setConfirmPartial(false)}
        title="Launch a Partial Syllabus CBT?"
        description="A full 75-question paper is not possible with your current chapters."
        confirmLabel={`Launch ${partialCount}-question CBT`}
        loading={launching}
        onConfirm={() => launch(true)}
      >
        <div className="space-y-3 text-sm">
          <p className="muted">
            The paper will contain only the authentic PYQs available in your selected chapters. Total marks
            will be recalculated ({partialCount * 4} marks) and the result will be labelled partial.
          </p>
          <ul className="space-y-1.5">
            {availability
              .filter((a) => !a.enough)
              .map((a) => (
                <li key={a.subject} className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs" style={{ backgroundColor: "var(--surface-2)" }}>
                  <span>{a.subject}</span>
                  <span className="tabular muted">
                    MCQ {Math.min(a.mcqAvailable, a.mcqRequired)}/{a.mcqRequired} · Num{" "}
                    {Math.min(a.numericalAvailable, a.numericalRequired)}/{a.numericalRequired}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={confirmAbandon}
        onClose={() => setConfirmAbandon(false)}
        title="Abandon this mock?"
        description="Your saved answers for this attempt will be deleted."
        confirmLabel="Abandon mock"
        tone="danger"
        onConfirm={abandon}
      />
    </div>
  );
}

function RequirementRow({ label, available, required, ok }: { label: string; available: number; required: number; ok: boolean }) {
  return (
    <div className="rounded-lg border px-2.5 py-2" style={{ borderColor: "var(--border)" }}>
      <div className="flex items-center justify-between text-xs">
        <span className="muted">{label}</span>
        <span className="tabular font-semibold" style={{ color: ok ? "var(--success)" : "var(--danger)" }}>
          {Math.min(available, required)}/{required}
        </span>
      </div>
      <Progress value={Math.min(available, required)} max={required} tone={ok ? "success" : "danger"} height={5} className="mt-1.5" />
      <p className="mt-1 text-[10px] muted">{available} available</p>
    </div>
  );
}
