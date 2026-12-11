"use client";

import Link from "next/link";
import { SUBJECT_ORDER, SYLLABUS, TOTAL_UNITS } from "@/lib/syllabus";
import { useChapterData } from "@/lib/use-chapters";
import { MARKING, chapterKey, type MarkingPattern, type Subject } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Notice, Progress, Spinner, SubjectDot } from "@/components/ui";
import { cn } from "@/lib/utils";
import { SUBJECT_ACCENT } from "@/lib/syllabus";

export default function ChaptersPage() {
  const {
    loading,
    error,
    saving,
    availability,
    countByKey,
    selectedSet,
    toggleChapter,
    selectAllAvailable,
    deselectAll,
    toggleSubject,
    marking,
    setMarkingPattern,
    totalSelectedQuestions,
    totalAvailableQuestions,
    staleCount,
  } = useChapterData();

  const availableUnits = availability.reduce((a, s) => a + s.availableUnits, 0);
  const selectedUnits = availability.reduce((a, s) => a + s.selectedUnits, 0);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm muted">
        <Spinner size={16} /> Loading live chapter availability…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Syllabus & Chapters</h1>
          <p className="mt-1 text-sm muted">
            JEE Main Paper 1 chapters — {TOTAL_UNITS} in all, one JSON import each. Only chapters with
            published PYQs can be selected.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {saving ? (
            <span className="flex items-center gap-1.5 text-xs muted"><Spinner size={12} /> Saving…</span>
          ) : (
            <span className="flex items-center gap-1.5 text-xs" style={{ color: "var(--success)" }}>
              <Icon name="check" size={13} /> Saved
            </span>
          )}
          <Link href="/generate" className="btn btn-primary btn-sm">
            Generate paper <Icon name="arrowRight" size={14} />
          </Link>
        </div>
      </div>

      {error && <Notice tone="danger" icon="alert" title="Chapter data issue">{error}</Notice>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MiniStat label="Available chapters" value={`${availableUnits} / ${TOTAL_UNITS}`} hint="Chapters with questions" />
        <MiniStat label="Selected chapters" value={`${selectedUnits}`} hint="Used for papers & mocks" />
        <MiniStat label="Eligible PYQs" value={totalSelectedQuestions.toLocaleString("en-IN")} hint={`of ${totalAvailableQuestions.toLocaleString("en-IN")} in the library`} />
        <MiniStat label="Marking scheme" value={marking === "2025_2026" ? "2025–26" : "Pre-2025"} hint={marking === "2025_2026" ? "+4 / −1 for both" : "+4/−1 MCQ · +4/0 Numerical"} />
      </div>

      {staleCount > 0 && (
        <Notice tone="warn" icon="alert" title={`${staleCount} selected chapter${staleCount > 1 ? "s" : ""} no longer have questions`}>
          Those chapters were unpublished and are excluded from generation until questions are available again.{" "}
          <button className="link" onClick={() => selectAllAvailable()}>Refresh selection</button>
        </Notice>
      )}

      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">Exam marking scheme</p>
            <p className="text-xs muted">{MARKING[marking].description}</p>
          </div>
          <div className="flex gap-1 rounded-xl border p-1" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}>
            {(Object.keys(MARKING) as MarkingPattern[]).map((pattern) => (
              <button
                key={pattern}
                onClick={() => setMarkingPattern(pattern)}
                className={cn("rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors")}
                style={
                  marking === pattern
                    ? { backgroundColor: "var(--surface)", color: "var(--fg)", boxShadow: "0 1px 2px rgba(0,0,0,.08)" }
                    : { color: "var(--muted)" }
                }
              >
                {MARKING[pattern].label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-secondary btn-sm" onClick={() => selectAllAvailable()}>
          <Icon name="check" size={14} /> Select all available
        </button>
        <button className="btn btn-secondary btn-sm" onClick={() => deselectAll()}>
          <Icon name="x" size={14} /> Deselect all
        </button>
        <span className="text-xs muted">
          {selectedUnits} selected · {availableUnits - selectedUnits} available but unselected
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {SUBJECT_ORDER.map((subject) => {
          const info = availability.find((a) => a.subject === subject)!;
          const chapters = SYLLABUS[subject];
          const allSelected = info.selectedUnits === info.availableUnits && info.availableUnits > 0;

          return (
            <section key={subject} className="card flex max-h-[68vh] flex-col overflow-hidden">
              <div className="border-b p-4" style={{ borderColor: "var(--border)" }}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-2 font-semibold">
                      <SubjectDot subject={subject} /> {subject}
                    </h2>
                    <p className="mt-0.5 text-xs muted">
                      {info.selectedUnits}/{info.availableUnits} available · {chapters.length} units
                    </p>
                  </div>
                  <button
                    className="btn btn-ghost btn-sm text-[11px]"
                    onClick={() => toggleSubject(subject, !allSelected)}
                    disabled={info.availableUnits === 0}
                    style={{ color: "var(--primary)" }}
                  >
                    {allSelected ? "Deselect all" : "Select all"}
                  </button>
                </div>
                <div className="mt-2.5">
                  <Progress
                    value={info.availableUnits}
                    max={chapters.length}
                    height={6}
                    tone={info.availableUnits === 0 ? "warn" : "brand"}
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] muted">
                    <span>{info.availableUnits === 0 ? "No chapters uploaded yet" : `${info.totalQuestions} PYQs published`}</span>
                    <span>{info.mcq} MCQ · {info.numerical} Num</span>
                  </div>
                </div>
              </div>

              <ul className="flex-1 overflow-y-auto scrollbar-thin">
                {chapters.map((chapter, idx) => {
                  const key = chapterKey(subject, chapter.name);
                  const stat = countByKey.get(key);
                  const available = (stat?.total ?? 0) > 0;
                  const checked = selectedSet.has(key);

                  return (
                    <li key={key}>
                      <button
                        type="button"
                        onClick={() => toggleChapter(subject, chapter.name)}
                        disabled={!available}
                        aria-pressed={checked}
                        className={cn(
                          "flex w-full items-start gap-3 border-b px-4 py-2.5 text-left transition-colors",
                          available ? "hover:bg-[var(--surface-2)]" : "cursor-not-allowed opacity-70",
                        )}
                        style={{ borderColor: "var(--border)" }}
                      >
                        <span
                          className={cn(
                            "mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors",
                          )}
                          style={{
                            backgroundColor: checked ? SUBJECT_ACCENT[subject] : "transparent",
                            borderColor: checked ? SUBJECT_ACCENT[subject] : "var(--border-strong)",
                            color: "#fff",
                          }}
                        >
                          {checked && <Icon name="check" size={12} strokeWidth={3} />}
                        </span>

                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span className="text-[11px] tabular muted">{String(idx + 1).padStart(2, "0")}</span>
                            <span className="text-sm font-medium leading-snug">{chapter.name}</span>
                            {chapter.outOfSyllabus && (
                              <span
                                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}
                                title="Dropped from the current JEE Main syllabus; past papers still have these questions."
                              >
                                Out of syllabus
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-snug muted">
                            {chapter.topics.slice(0, 3).join(" · ")}
                          </span>
                          {available ? (
                            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className="badge badge-success !py-0">{stat!.total} PYQs</span>
                              <span className="badge !py-0">{stat!.mcq} MCQ</span>
                              <span className="badge !py-0">{stat!.numerical} Num</span>
                              {stat!.years_covered > 0 && (
                                <span className="badge !py-0">
                                  {stat!.first_year}{stat!.last_year !== stat!.first_year ? `–${stat!.last_year}` : ""}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="badge badge-warn mt-1 !py-0">
                              <Icon name="alert" size={10} /> Not Uploaded Yet
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      <p className="text-center text-xs muted">
        Chapters unlock automatically as soon as the admin publishes questions for them.
      </p>
    </div>
  );
}

function MiniStat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="card p-3.5">
      <p className="text-[11px] font-bold uppercase tracking-wider muted">{label}</p>
      <p className="mt-1 text-xl font-bold tabular">{value}</p>
      <p className="text-[11px] muted">{hint}</p>
    </div>
  );
}
