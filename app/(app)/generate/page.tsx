"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useChapterData } from "@/lib/use-chapters";
import { fetchQuestionPool, fetchQuestionsByIds } from "@/lib/data";
import { generatePaper } from "@/lib/generator";
import { chapterAccuracy } from "@/lib/scoring";
import { MARKING, type MarkingPattern, type MockAttempt, type PaperMode, type Subject } from "@/lib/types";
import { chapterKey } from "@/lib/types";
import { SUBJECT_ORDER } from "@/lib/syllabus";
import { uid } from "@/lib/utils";
import { Icon, type IconName } from "@/components/icons";
import { Notice, SectionHeader, Spinner, SubjectDot } from "@/components/ui";
import { cn } from "@/lib/utils";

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
  const { store, profile, user, loading: authLoading } = useAuth();
  const chapters = useChapterData();

  const [mode, setMode] = useState<PaperMode>("practice");
  const [scope, setScope] = useState<"combined" | Subject>("combined");
  const [count, setCount] = useState(20);
  const [attempts, setAttempts] = useState<MockAttempt[]>([]);
  const [generating, setGenerating] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    store.listAttempts().then(setAttempts).catch(() => setAttempts([]));
  }, [store, authLoading, user?.id]);

  const marking: MarkingPattern = profile?.marking_pattern ?? chapters.marking;

  const availableSubjects = useMemo(
    () => SUBJECT_ORDER.filter((s) => (chapters.availability.find((a) => a.subject === s)?.selectedQuestions ?? 0) > 0),
    [chapters.availability],
  );

  const eligible = useMemo(() => {
    if (scope === "combined") return chapters.totalSelectedQuestions;
    return chapters.availability.find((a) => a.subject === scope)?.selectedQuestions ?? 0;
  }, [scope, chapters]);

  const perSubject = useMemo(() => {
    if (scope !== "combined") return [];
    return availableSubjects.map((s) => {
      const a = chapters.availability.find((x) => x.subject === s)!;
      const share = Math.floor(count / Math.max(1, availableSubjects.length));
      return { subject: s, eligible: a.selectedQuestions, share, enough: a.selectedQuestions >= share };
    });
  }, [scope, availableSubjects, count, chapters.availability]);

  const weakAvailable = useMemo(() => chapterAccuracy(attempts).some((c) => c.attempts >= 3), [attempts]);
  const maxCount = Math.max(5, Math.min(100, eligible));
  const effectiveCount = Math.min(count, maxCount);

  async function handleGenerate() {
    setError(null);
    if (!eligible) {
      setError("Select at least one chapter with published questions before generating.");
      return;
    }
    setGenerating(true);
    try {
      setStage("Loading eligible questions…");
      const pool = await fetchQuestionPool(
        scope === "combined"
          ? chapters.effectiveSelected
          : chapters.effectiveSelected.filter((k) => k.startsWith(`${scope}::`)),
      );

      const subjects: Subject[] = scope === "combined" ? availableSubjects : [scope];

      const accMap: Record<string, { accuracy: number; attempts: number }> = {};
      for (const row of chapterAccuracy(attempts)) {
        accMap[chapterKey(row.subject, row.chapter)] = { accuracy: row.accuracy, attempts: row.attempts };
      }

      setStage("Balancing your paper…");
      const selection = generatePaper({
        pool,
        subjects,
        count: effectiveCount,
        mode,
        chapterAccuracy: accMap,
      });

      if (!selection.questions.length) {
        setError("No questions matched this configuration. Try widening your chapters or mode.");
        return;
      }

      setStage("Saving paper…");
      const ids = selection.questions.map((q) => q.id);
      // Warm the browser cache with the full question set.
      await fetchQuestionsByIds(ids);

      const modeLabel = MODES.find((m) => m.id === mode)!.label;
      const scopeLabel = scope === "combined" ? "Combined PCM" : scope;

      const paper = await store.savePaper({
        id: uid(),
        title: `${modeLabel} Paper · ${scopeLabel}`,
        mode,
        subject_scope: scopeLabel,
        question_ids: ids,
        created_at: new Date().toISOString(),
      });

      router.push(`/paper/${paper.id}${selection.delivered < effectiveCount ? "?short=1" : ""}`);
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
        <Spinner size={16} /> Loading question pool…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Intelligent Paper Generator</h1>
        <p className="mt-1 text-sm muted">
          Every question is a real previous-year question from your selected chapters — never generated
          content.
        </p>
      </div>

      {chapters.totalSelectedQuestions === 0 && (
        <Notice tone="warn" icon="alert" title="No eligible questions yet">
          {chapters.availability.some((a) => a.availableUnits > 0)
            ? "Your selected chapters have no published questions. "
            : "The library has no published questions yet. "}
          <Link href="/chapters" className="link">Open chapters →</Link>
        </Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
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
              <div className="flex items-end justify-between">
                <label className="label mb-0" htmlFor="count">Number of questions</label>
                <div className="flex items-center gap-2">
                  <input
                    id="count"
                    type="number"
                    min={5}
                    max={maxCount}
                    value={effectiveCount}
                    onChange={(e) => setCount(Number(e.target.value))}
                    className="input w-20 py-1.5 text-center tabular"
                  />
                </div>
              </div>
              <input
                type="range"
                min={5}
                max={Math.max(5, Math.min(100, eligible))}
                step={5}
                value={effectiveCount}
                onChange={(e) => setCount(Number(e.target.value))}
                className="mt-2 w-full accent-[var(--primary)]"
                aria-label="Question count"
              />
              <div className="mt-1 flex justify-between text-[11px] muted">
                <span>5</span>
                <span>Eligible pool: {eligible.toLocaleString("en-IN")} questions</span>
                <span>{Math.max(5, Math.min(100, eligible))}</span>
              </div>
            </div>
          </section>

          {error && <Notice tone="danger" icon="alert" title="Generation failed">{error}</Notice>}
        </div>

        <aside className="space-y-4">
          <section className="card sticky top-20 p-5">
            <h3 className="text-sm font-semibold">Paper summary</h3>

            <dl className="mt-3 space-y-2 text-sm">
              <Row label="Mode" value={MODES.find((m) => m.id === mode)!.label} />
              <Row label="Scope" value={scope === "combined" ? "Combined PCM" : scope} />
              <Row label="Questions" value={`${effectiveCount}`} />
              <Row label="Marks" value={`${effectiveCount * 4}`} />
              <Row
                label="Marking"
                value={marking === "2025_2026" ? "+4 / −1" : "+4/−1 MCQ, +4/0 Num"}
              />
            </dl>

            {scope === "combined" && perSubject.length > 0 && (
              <div className="mt-4 space-y-2 border-t pt-3" style={{ borderColor: "var(--border)" }}>
                <p className="text-[11px] font-bold uppercase tracking-wider muted">Subject split</p>
                {perSubject.map((p) => (
                  <div key={p.subject} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5">
                      <SubjectDot subject={p.subject} /> {p.subject}
                    </span>
                    <span className={cn("tabular", !p.enough && "font-semibold")} style={{ color: p.enough ? "var(--muted)" : "var(--warn)" }}>
                      {p.share} of {p.eligible}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <button
              className="btn btn-primary mt-4 w-full"
              onClick={handleGenerate}
              disabled={generating || eligible === 0}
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
              Questions are extracted verbatim from official chapter PDFs. If an original diagram could
              not be recovered, the question is flagged instead of being illustrated.
            </p>
          </div>
        </aside>
      </div>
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
