"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useChapterData } from "@/lib/use-chapters";
import { fetchYearCounts, selectPaperQuestions } from "@/lib/data";
import { guestStore } from "@/lib/local-store";
import { totalsForYears, yearOptions, yearsLabel, type YearCount } from "@/lib/years";
import { YearFilter } from "@/components/year-filter";
import { MAX_PAPER_QUESTIONS } from "@/lib/generator";
import { isOwner } from "@/lib/owner";
import { chapterAccuracy } from "@/lib/scoring";
import { MARKING, type MarkingPattern, type MockAttempt, type PaperMode, type Subject } from "@/lib/types";
import { chapterKey } from "@/lib/types";
import { SUBJECT_ORDER } from "@/lib/syllabus";
import { uid } from "@/lib/utils";
import { Icon, type IconName } from "@/components/icons";
import { Notice, SectionHeader, Spinner, SubjectDot, Tabs } from "@/components/ui";
import { cn } from "@/lib/utils";
import { RealPaperMock } from "@/components/real-paper-mock";

const MODES: { id: PaperMode; label: string; icon: IconName; blurb: string; detail: string }[] = [
  {
    id: "revision",
    label: "Revision",
    icon: "refresh",
    blurb: "Recurring & high-yield",
    detail: "Weights questions toward concept clusters that repeat most often across years — ideal for a quick consolidation pass.",
  },
  {
    id: "practice",
    label: "Practice",
    icon: "target",
    blurb: "Balanced paper",
    detail: "A balanced Easy / Moderate / Hard mix spread across different exam years and shifts.",
  },
  {
    id: "challenge",
    label: "Challenge",
    icon: "flag",
    blurb: "Hard & conceptually tough",
    detail: "Mostly Hard questions with high-frequency clusters — for the final stretch before the exam.",
  },
  {
    id: "weak",
    label: "Weak Chapter",
    icon: "trending",
    blurb: "Fix your weakest areas",
    detail: "Prioritises the chapters with the lowest accuracy in your mock history.",
  },
];

export default function GeneratePage() {
  const router = useRouter();
  const { store, profile, user, isAdmin, loading: authLoading } = useAuth();
  // The owner draws as many questions as they like; the ceiling is for students.
  const owner = isOwner(user?.email, isAdmin);
  const paperCap = owner ? Number.POSITIVE_INFINITY : MAX_PAPER_QUESTIONS;
  const chapters = useChapterData();

  const [source, setSource] = useState<"chapters" | "real_paper">("chapters");
  const [mode, setMode] = useState<PaperMode>("practice");
  const [scope, setScope] = useState<"combined" | Subject>("combined");
  const [pattern, setPattern] = useState<"custom" | "jee">("custom");
  const [mcqCount, setMcqCount] = useState(15);
  const [numericalCount, setNumericalCount] = useState(5);
  const [attempts, setAttempts] = useState<MockAttempt[]>([]);
  const [yearCounts, setYearCounts] = useState<YearCount[]>([]);
  /** null = every year; the picker never leaves this empty. */
  const [years, setYears] = useState<number[] | null>(null);
  const [generating, setGenerating] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "real") setSource("real_paper");
  }, []);

  useEffect(() => {
    if (authLoading) return;
    store.listAttempts().then(setAttempts).catch(() => setAttempts([]));
  }, [store, authLoading, user?.id]);

  useEffect(() => {
    let cancelled = false;
    fetchYearCounts()
      .then((rows) => {
        if (!cancelled) setYearCounts(rows);
      })
      .catch(() => {
        /* the picker falls back to the chapter totals */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const marking: MarkingPattern = profile?.marking_pattern ?? chapters.marking;

  const availableSubjects = useMemo(
    () => SUBJECT_ORDER.filter((s) => (chapters.availability.find((a) => a.subject === s)?.selectedQuestions ?? 0) > 0),
    [chapters.availability],
  );

  const eligible = useMemo(() => {
    if (scope === "combined") return chapters.totalSelectedQuestions;
    return chapters.availability.find((a) => a.subject === scope)?.selectedQuestions ?? 0;
  }, [scope, chapters]);

  const weakAvailable = useMemo(() => chapterAccuracy(attempts).some((c) => c.attempts >= 3), [attempts]);

  /** Chapter keys inside the current scope — a single subject, or all of them. */
  const scopeKeys = useMemo(
    () =>
      scope === "combined"
        ? chapters.effectiveSelected
        : chapters.effectiveSelected.filter((k) => k.startsWith(`${scope}::`)),
    [scope, chapters.effectiveSelected],
  );

  /** Years the chapters in scope actually have questions in, newest first. */
  const scopeYears = useMemo(() => yearOptions(yearCounts, scopeKeys), [yearCounts, scopeKeys]);

  /**
   * MCQ / integer availability for the chapters in scope, narrowed to the chosen
   * years. Falls back to the chapter totals when the year breakdown isn't loaded,
   * so the generator never shows zero availability it can't justify.
   */
  const typePool = useMemo(() => {
    const tallyFromYears = (keys: string[]) => totalsForYears(yearOptions(yearCounts, keys), years);
    if (yearCounts.length) {
      const perSubject = Object.fromEntries(
        SUBJECT_ORDER.map((sub) => [
          sub,
          tallyFromYears(scopeKeys.filter((k) => k.startsWith(`${sub}::`))),
        ]),
      ) as Record<Subject, { total: number; mcq: number; numerical: number }>;
      return { all: tallyFromYears(scopeKeys), perSubject };
    }
    const tallyFromChapters = (keys: string[]) => {
      const out = { total: 0, mcq: 0, numerical: 0 };
      for (const key of keys) {
        const stat = chapters.countByKey.get(key);
        if (!stat) continue;
        out.total += stat.total;
        out.mcq += stat.mcq;
        out.numerical += stat.numerical;
      }
      return out;
    };
    const perSubject = Object.fromEntries(
      SUBJECT_ORDER.map((sub) => [
        sub,
        tallyFromChapters(scopeKeys.filter((k) => k.startsWith(`${sub}::`))),
      ]),
    ) as Record<Subject, { total: number; mcq: number; numerical: number }>;
    return { all: tallyFromChapters(scopeKeys), perSubject };
  }, [yearCounts, years, scopeKeys, chapters.countByKey]);

  const subjectsInScope: Subject[] = scope === "combined" ? availableSubjects : [scope];

  /** JEE Main pattern: 25 questions per section = 20 MCQs + 5 integer-type. */
  const JEE_PER_SECTION = { mcq: 20, numerical: 5 };
  const jeeTotals = {
    mcq: JEE_PER_SECTION.mcq * subjectsInScope.length,
    numerical: JEE_PER_SECTION.numerical * subjectsInScope.length,
  };

  const rawWanted =
    pattern === "jee"
      ? jeeTotals
      : {
          mcq: Math.min(mcqCount, typePool.all.mcq),
          numerical: Math.min(numericalCount, typePool.all.numerical),
        };
  // A student's paper stops at 150 — the server refuses anything larger even if
  // this clamp is bypassed. The owner has no ceiling.
  const overCap = rawWanted.mcq + rawWanted.numerical > paperCap;
  const wanted = overCap
    ? {
        mcq: Math.floor((rawWanted.mcq * paperCap) / (rawWanted.mcq + rawWanted.numerical)),
        numerical: Math.floor((rawWanted.numerical * paperCap) / (rawWanted.mcq + rawWanted.numerical)),
      }
    : rawWanted;
  const totalWanted = wanted.mcq + wanted.numerical;

  /** Section-by-section feasibility, shown before the student generates. */
  const sectionPlan = subjectsInScope.map((sub) => {
    const avail = typePool.perSubject[sub] ?? { mcq: 0, numerical: 0 };
    const want =
      pattern === "jee"
        ? JEE_PER_SECTION
        : {
            mcq: Math.round((wanted.mcq * avail.mcq) / Math.max(1, typePool.all.mcq)),
            numerical: Math.round((wanted.numerical * avail.numerical) / Math.max(1, typePool.all.numerical)),
          };
    return {
      subject: sub,
      avail,
      want,
      shortMcq: Math.max(0, want.mcq - avail.mcq),
      shortNumerical: Math.max(0, want.numerical - avail.numerical),
    };
  });
  const anyShortage = sectionPlan.some((s) => s.shortMcq > 0 || s.shortNumerical > 0);

  async function handleGenerate() {
    setError(null);
    if (!eligible) {
      setError("Select at least one chapter with published questions before generating.");
      return;
    }
    if (totalWanted === 0) {
      setError(
        scopeYears.length && typePool.all.total === 0
          ? "No questions fall in the years you selected — switch a year back on."
          : "Choose at least one MCQ or one integer-type question.",
      );
      return;
    }
    setGenerating(true);
    try {
      const accMap: Record<string, { accuracy: number; attempts: number }> = {};
      for (const row of chapterAccuracy(attempts)) {
        accMap[chapterKey(row.subject, row.chapter)] = { accuracy: row.accuracy, attempts: row.attempts };
      }

      // The server holds the bank; this ask describes the scope and comes back
      // with the chosen questions only — never the pool they were drawn from.
      setStage("Choosing questions…");
      const selection = await selectPaperQuestions({
        keys: scopeKeys,
        years: years ?? null,
        mode,
        mcq: wanted.mcq,
        numerical: wanted.numerical,
        chapterAccuracy: accMap,
        // A guest keeps their papers in this browser, so this is the only place
        // their history exists. Signed-in readers are looked up server-side.
        seen:
          store.kind === "guest"
            ? guestStore.getPapers().flatMap((paper) => paper.question_ids ?? [])
            : undefined,
      });

      if (!selection.ids.length) {
        setError(
          "No questions matched this configuration. Try widening your chapters, years or mode.",
        );
        return;
      }

      setStage("Saving paper…");
      const ids = selection.ids;

      const modeLabel = MODES.find((m) => m.id === mode)!.label;
      const scopeLabel = scope === "combined" ? "Combined PCM" : scope;

      const paper = await store.savePaper({
        id: uid(),
        title:
          pattern === "jee"
            ? `JEE Main Pattern · ${scopeLabel}`
            : `${modeLabel} Paper · ${scopeLabel}`,
        mode,
        subject_scope: scopeLabel,
        question_ids: ids,
        question_sig: selection.sig,
        created_at: new Date().toISOString(),
      });

      const params = new URLSearchParams();
      if (selection.delivered < selection.requested) params.set("short", "1");
      // Said on the paper itself: how much of it the reader has seen before.
      if (selection.reused !== undefined) params.set("reused", String(selection.reused));
      const qs = params.toString();
      router.push(`/paper/${paper.id}${qs ? `?${qs}` : ""}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not generate the paper.");
    } finally {
      setGenerating(false);
      setStage("");
    }
  }

  if (authLoading || chapters.loading) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm muted">
        <Spinner size={16} /> Loading your chapters…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Intelligent Paper Generator</h1>
          <p className="mt-1 text-sm muted">
            {source === "real_paper"
              ? "Open any real JEE Main 2025–2026 date & shift paper to export Question Paper, Answer Key, and Detailed Solutions PDFs."
              : "Every question is a real previous-year question from your selected chapters — never generated content."}
          </p>
        </div>
        <Tabs
          value={source}
          onChange={setSource}
          tabs={[
            { id: "chapters", label: "Custom from Chapters", icon: "sparkles" },
            { id: "real_paper", label: "Real Date & Shift Paper", icon: "file" },
          ]}
        />
      </div>

      {source === "real_paper" ? (
        <div className="space-y-4">
          <RealPaperMock marking={marking} primaryAction="paper" />
          <div className="card p-4 text-xs muted">
            <p className="font-semibold" style={{ color: "var(--fg)" }}>
              What you get on the Paper page
            </p>
            <ul className="mt-1.5 list-inside list-disc space-y-0.5">
              <li>
                <strong>Question Paper PDF</strong> — clean NTA-ordered sections (Physics, Chemistry, Mathematics) with no answers shown.
              </li>
              <li>
                <strong>Official Answer Key PDF</strong> — compact Q1–Q75 key grid matching the paper numbering.
              </li>
              <li>
                <strong>Detailed Solutions PDF</strong> — worked step-by-step solutions (automatically writes any missing ones before printing).
              </li>
            </ul>
          </div>
        </div>
      ) : (
        <>
          {chapters.totalSelectedQuestions === 0 && (
            <Notice tone="warn" icon="alert" title="No eligible questions yet">
              {chapters.availability.some((a) => a.availableUnits > 0)
                ? "Your selected chapters have no published questions. "
                : "The library has no published questions yet. "}
              <Link href="/chapters" className="link">Open chapters →</Link>
            </Notice>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <section className="card p-5">
            <SectionHeader title="1 · Choose a mode" subtitle="Each mode changes how questions are weighted." />
            <div className="grid gap-2.5 sm:grid-cols-2">
              {MODES.map((m) => {
                const active = mode === m.id;
                const disabled = m.id === "weak" && !weakAvailable;
                return (
                  <button
                    key={m.id}
                    onClick={() => setMode(m.id)}
                    className={cn(
                      "relative rounded-xl border p-3.5 text-left transition-all",
                      active ? "shadow-sm" : "hover:border-[var(--border-strong)]",
                    )}
                    style={{
                      borderColor: active ? "var(--primary)" : "var(--border)",
                      backgroundColor: active ? "var(--primary-soft)" : "var(--surface-2)",
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-semibold">
                        <Icon name={m.icon} size={15} /> {m.label}
                      </span>
                      <span
                        className="grid h-4 w-4 place-items-center rounded-full border"
                        style={{ borderColor: active ? "var(--primary)" : "var(--border-strong)" }}
                      >
                        {active && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--primary)" }} />}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-medium" style={{ color: active ? "var(--primary)" : "var(--fg-soft)" }}>
                      {m.blurb}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed muted">{m.detail}</p>
                    {disabled && (
                      <p className="mt-1 text-[11px] font-medium" style={{ color: "var(--warn)" }}>
                        Needs mock history — falls back to balanced practice.
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="card p-5">
            <SectionHeader title="2 · Scope & size" subtitle="Only selected chapters can be used." />

            <div className="flex flex-wrap gap-1.5">
              <ScopeChip
                active={scope === "combined"}
                onClick={() => setScope("combined")}
                label="Combined PCM"
                count={chapters.totalSelectedQuestions}
              />
              {SUBJECT_ORDER.map((s) => {
                const a = chapters.availability.find((x) => x.subject === s)!;
                return (
                  <ScopeChip
                    key={s}
                    active={scope === s}
                    onClick={() => setScope(s)}
                    label={s}
                    count={a.selectedQuestions}
                    disabled={a.selectedQuestions === 0}
                  />
                );
              })}
            </div>

            <div className="mt-5">
              <p className="label mb-1.5">Paper pattern</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <PatternCard
                  active={pattern === "custom"}
                  onClick={() => setPattern("custom")}
                  title="Custom mix"
                  detail="Pick exactly how many MCQs and integer-type questions you want."
                />
                <PatternCard
                  active={pattern === "jee"}
                  onClick={() => setPattern("jee")}
                  title="JEE Main pattern"
                  detail={`25 per section — 20 MCQ + 5 integer. ${subjectsInScope.length} selected section${subjectsInScope.length === 1 ? "" : "s"} = ${jeeTotals.mcq + jeeTotals.numerical} questions · ${(jeeTotals.mcq + jeeTotals.numerical) * 4} marks.`}
                />
              </div>

              {pattern === "custom" ? (
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <CountField
                    id="mcq"
                    label="MCQs"
                    value={wanted.mcq}
                    max={owner ? typePool.all.mcq : Math.min(typePool.all.mcq, MAX_PAPER_QUESTIONS)}
                    onChange={setMcqCount}
                  />
                  <CountField
                    id="numerical"
                    label="Integer type"
                    value={wanted.numerical}
                    max={owner ? typePool.all.numerical : Math.min(typePool.all.numerical, MAX_PAPER_QUESTIONS)}
                    onChange={setNumericalCount}
                  />
                </div>
              ) : (
                <div className="mt-4 space-y-2 rounded-xl border p-3" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}>
                  {sectionPlan.map((row) => (
                    <div key={row.subject} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                      <span className="flex items-center gap-1.5 font-medium">
                        <SubjectDot subject={row.subject} /> {row.subject}
                      </span>
                      <span className="tabular muted">
                        <span style={{ color: row.shortMcq ? "var(--warn)" : "var(--fg-soft)" }}>
                          {Math.min(row.want.mcq, row.avail.mcq)} / {row.want.mcq} MCQ
                        </span>
                        <span className="mx-1.5 opacity-40">·</span>
                        <span style={{ color: row.shortNumerical ? "var(--warn)" : "var(--fg-soft)" }}>
                          {Math.min(row.want.numerical, row.avail.numerical)} / {row.want.numerical} integer
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] muted">
                <span>
                  Total {totalWanted} questions · {totalWanted * 4} marks
                  {pattern === "custom" && ` · ${typePool.all.mcq.toLocaleString("en-IN")} MCQ + ${typePool.all.numerical.toLocaleString("en-IN")} integer in your chapters`}
                  {overCap && ` · capped at ${paperCap} questions`}
                </span>
                {anyShortage && (
                  <span style={{ color: "var(--warn)" }}>
                    Some sections are short — the paper will be generated with what exists.
                  </span>
                )}
              </div>
            </div>
          </section>

          <section className="card p-5">
            <SectionHeader
              title="3 · Years"
              subtitle="Every question comes from one of these years — switch off any year you want to keep unused."
            />
            <YearFilter options={scopeYears} selected={years} onChange={setYears} />
          </section>

          {error && <Notice tone="danger" icon="alert" title="Generation failed">{error}</Notice>}
        </div>

        <aside className="min-w-0 space-y-4">
          <section className="card p-5 lg:sticky lg:top-20">
            <h3 className="text-sm font-semibold">Paper summary</h3>

            <dl className="mt-3 space-y-2 text-sm">
              <Row label="Mode" value={MODES.find((m) => m.id === mode)!.label} />
              <Row label="Scope" value={scope === "combined" ? "Combined PCM" : scope} />
              <Row label="Years" value={scopeYears.length ? yearsLabel(scopeYears, years) : "—"} />
              <Row label="MCQs" value={`${wanted.mcq}`} />
              <Row label="Integer type" value={`${wanted.numerical}`} />
              <Row label="Questions" value={`${totalWanted}`} />
              <Row label="Marks" value={`${totalWanted * 4}`} />
              <Row
                label="Marking"
                value={marking === "2025_2026" ? "+4 / −1" : "+4/−1 MCQ, +4/0 Num"}
              />
            </dl>

            {sectionPlan.length > 0 && (
              <div className="mt-4 space-y-2 border-t pt-3" style={{ borderColor: "var(--border)" }}>
                <p className="text-[11px] font-bold uppercase tracking-wider muted">Section split</p>
                {sectionPlan.map((row) => {
                  const enough = row.shortMcq === 0 && row.shortNumerical === 0;
                  return (
                    <div key={row.subject} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5">
                        <SubjectDot subject={row.subject} /> {row.subject}
                      </span>
                      <span className={cn("tabular", !enough && "font-semibold")} style={{ color: enough ? "var(--muted)" : "var(--warn)" }}>
                        {Math.min(row.want.mcq, row.avail.mcq)} MCQ + {Math.min(row.want.numerical, row.avail.numerical)} int
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            <button
              className="btn btn-primary mt-4 w-full"
              onClick={handleGenerate}
              disabled={generating || eligible === 0 || totalWanted === 0}
            >
              {generating ? <Spinner size={15} /> : <Icon name="sparkles" size={15} />}
              {generating ? stage || "Generating…" : "Generate paper"}
            </button>
            <p className="mt-2 text-center text-[11px] muted">
              {MARKING[marking].description}
            </p>
          </section>

          <div className="card p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <Icon name="shield" size={13} /> Authenticity guarantee
            </p>
            <p className="mt-1 text-[11px] leading-relaxed muted">
              Questions are transcribed verbatim from official papers. If an original diagram could not
              be recovered, the question is flagged instead of being illustrated.
            </p>
          </div>
        </aside>
      </div>
        </>
      )}
    </div>
  );
}

function ScopeChip({
  active,
  onClick,
  label,
  count,
  disabled,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors disabled:opacity-40"
      style={{
        borderColor: active ? "var(--primary)" : "var(--border)",
        backgroundColor: active ? "var(--primary-soft)" : "var(--surface-2)",
        color: active ? "var(--primary)" : "var(--fg-soft)",
      }}
    >
      <span className="block">{label}</span>
      <span className="block text-[10px] tabular opacity-70">{count} eligible</span>
    </button>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="muted">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}

function PatternCard({
  active,
  onClick,
  title,
  detail,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  detail: string;
}) {
  return (
    <button
      onClick={onClick}
      className="rounded-xl border p-3 text-left transition-all"
      style={{
        borderColor: active ? "var(--primary)" : "var(--border)",
        backgroundColor: active ? "var(--primary-soft)" : "var(--surface-2)",
      }}
    >
      <span className="flex items-center gap-2 text-sm font-semibold" style={{ color: active ? "var(--primary)" : undefined }}>
        <span
          className="grid h-4 w-4 place-items-center rounded-full border"
          style={{ borderColor: active ? "var(--primary)" : "var(--border-strong)" }}
        >
          {active && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--primary)" }} />}
        </span>
        {title}
      </span>
      <span className="mt-1 block text-[11px] leading-relaxed muted">{detail}</span>
    </button>
  );
}

function CountField({
  id,
  label,
  value,
  max,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const limit = Math.max(0, max);
  return (
    <div>
      <div className="flex items-end justify-between">
        <label className="label mb-0" htmlFor={id}>
          {label}
        </label>
        <input
          id={id}
          type="number"
          min={0}
          max={limit}
          value={value}
          onChange={(e) => onChange(Math.max(0, Math.min(limit, Number(e.target.value) || 0)))}
          className="input w-20 py-1.5 text-center tabular"
        />
      </div>
      <input
        type="range"
        min={0}
        max={limit}
        value={Math.min(value, limit)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-2 w-full accent-[var(--primary)]"
        aria-label={`${label} count`}
        disabled={limit === 0}
      />
      <div className="mt-1 flex justify-between text-[11px] muted">
        <span>0</span>
        <span>{limit.toLocaleString("en-IN")} available</span>
        <span>{limit}</span>
      </div>
    </div>
  );
}
