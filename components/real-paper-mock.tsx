"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { fetchQuestionsByIds, fetchRealPapers, selectRealPaper, type RealPaperCatalogue, type RealPaperSummary } from "@/lib/data";
import { createMockState } from "@/lib/mock";
import { MOCK_STRUCTURE } from "@/lib/generator";
import type { MarkingPattern, MockState } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Notice, SectionHeader, Spinner } from "@/components/ui";

const SESSION_LABEL: Record<string, string> = {
  "Session 1": "January session",
  "Session 2": "April session",
};

function sessionLabel(session: string): string {
  return SESSION_LABEL[session] ?? session;
}

/**
 * "Give me the paper from 8 April, evening shift."
 *
 * Only 2025 and 2026 exist here, and only the two sessions the owner allows.
 * When the bank holds the whole paper the mock is that paper, word for word.
 * When it does not — which, today, is every paper — the mock is still 75
 * questions, still drawn from 2025–26, and the card says exactly how many are
 * really from the date asked for and which paper the bank holds most of. It
 * never calls a reconstruction an exact paper.
 */
export function RealPaperMock({ marking }: { marking: MarkingPattern }) {
  const router = useRouter();
  const { store } = useAuth();

  const [catalogue, setCatalogue] = useState<RealPaperCatalogue | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [session, setSession] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchRealPapers()
      .then((payload) => {
        if (cancelled) return;
        setCatalogue(payload);
        const first = payload.papers[0] ?? null;
        if (first) {
          setYear(first.year);
          setSession(first.session);
          setKey(first.key);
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
    const list = [...new Set((catalogue?.papers ?? []).filter((p) => p.year === year).map((p) => p.session))];
    return list.sort((a, b) => a.localeCompare(b));
  }, [catalogue, year]);

  const options = useMemo(
    () => (catalogue?.papers ?? []).filter((paper) => paper.year === year && paper.session === session),
    [catalogue, year, session],
  );

  const selected: RealPaperSummary | null = options.find((paper) => paper.key === key) ?? options[0] ?? null;

  function chooseYear(next: number) {
    setYear(next);
    const nextSessions = [...new Set((catalogue?.papers ?? []).filter((p) => p.year === next).map((p) => p.session))].sort(
      (a, b) => a.localeCompare(b),
    );
    const keep = session && nextSessions.includes(session) ? session : (nextSessions[0] ?? null);
    setSession(keep);
    const first = (catalogue?.papers ?? []).find((p) => p.year === next && p.session === keep) ?? null;
    setKey(first?.key ?? null);
  }

  function chooseSession(next: string) {
    setSession(next);
    const first = (catalogue?.papers ?? []).find((p) => p.year === year && p.session === next) ?? null;
    setKey(first?.key ?? null);
  }

  async function start() {
    if (!selected) return;
    setLaunching(true);
    setError(null);
    try {
      const built = await selectRealPaper(selected.key);
      if (!built.ids.length) {
        setError("The bank cannot build this paper yet.");
        return;
      }
      const full = await fetchQuestionsByIds(built.ids, built.sig);
      const ordered = built.ids.map((id) => full.find((q) => q.id === id)).filter((q): q is NonNullable<typeof q> => Boolean(q));
      const isPartial = ordered.length < MOCK_STRUCTURE.questionsTotal;

      const state: MockState = createMockState({
        title: built.exact
          ? `JEE Main ${selected.label} · exact paper`
          : `JEE Main ${selected.label} · ${built.fromTarget}/75 real + nearest dates`,
        questions: ordered,
        markingPattern: marking,
        isPartial,
        questionSig: built.sig,
      });
      await store.saveActiveMock(state);
      router.push("/mock/run");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start that paper.");
    } finally {
      setLaunching(false);
    }
  }

  const mostComplete = catalogue?.mostComplete ?? null;
  const heldPct = selected ? Math.round((selected.total / MOCK_STRUCTURE.questionsTotal) * 100) : 0;

  return (
    <section className="card p-5">
      <SectionHeader
        title="The real paper of a date"
        subtitle="JEE Main 2025 and 2026, January and April sessions — nothing older is ever pulled in. Pick a date and shift and get its 75 questions."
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
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="label">Year</span>
              <select className="select" value={year ?? ""} onChange={(e) => chooseYear(Number(e.target.value))}>
                {years.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">Session</span>
              <select className="select" value={session ?? ""} onChange={(e) => chooseSession(e.target.value)}>
                {sessions.map((option) => (
                  <option key={option} value={option}>
                    {sessionLabel(option)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">Date &amp; shift</span>
              <select className="select" value={selected?.key ?? ""} onChange={(e) => setKey(e.target.value)}>
                {options.map((paper) => (
                  <option key={paper.key} value={paper.key}>
                    {paper.label} — {paper.total}/75
                  </option>
                ))}
              </select>
            </label>
          </div>

          {selected && (
            <div className="mt-4 rounded-xl border px-3.5 py-3" style={{ borderColor: "var(--border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">{selected.label}</p>
                <span className={selected.complete ? "badge badge-success" : "badge badge-warn"}>
                  {selected.complete ? "Exact paper available" : `${selected.total}/75 in the bank`}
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
              <p className="mt-2 text-xs muted">
                {selected.complete
                  ? `All ${MOCK_STRUCTURE.questionsTotal} questions of this paper are in the bank. This mock will be the paper itself.`
                  : `${selected.total} of the ${MOCK_STRUCTURE.questionsTotal} questions from this shift are in the bank. The rest of the 75 come from the nearest 2025–26 dates — same session first — and the paper is labelled as a reconstruction, never as the exact paper.`}
              </p>
              {!selected.complete && mostComplete && (
                <p className="mt-1.5 text-xs muted">
                  Most complete paper in the bank: <strong>{mostComplete.label}</strong> ({mostComplete.total}/75).
                </p>
              )}
            </div>
          )}

          {error && (
            <div className="mt-4">
              <Notice tone="danger" icon="alert" title="Could not start that paper">
                {error}
              </Notice>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button className="btn btn-primary" disabled={launching || !selected} onClick={start}>
              {launching ? <Spinner size={15} /> : <Icon name="play" size={15} />}
              {selected?.complete
                ? "Start the exact paper"
                : `Start this date · ${selected?.total ?? 0} real + ${MOCK_STRUCTURE.questionsTotal - (selected?.total ?? 0)} nearest`}
            </button>
            <span className="text-xs muted">
              {MOCK_STRUCTURE.questionsTotal} questions · {MOCK_STRUCTURE.durationSec / 3600}-hour timer · ignores your chapter
              filter (a real paper covers the whole syllabus)
            </span>
          </div>
        </>
      )}

      {catalogue && catalogue.undated > 0 && (
        <p className="mt-3 text-[11px] muted">
          {catalogue.undated} question{catalogue.undated === 1 ? "" : "s"} from these years carry no readable date, so they can
          only be used to fill a paper — never to name one.
        </p>
      )}
    </section>
  );
}
