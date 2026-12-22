"use client";

import { useEffect, useMemo, useState } from "react";
import { adminSearchQuestions } from "@/lib/data";
import { SUBJECT_ACCENT } from "@/lib/sections";
import { MARKING, type Question } from "@/lib/types";
import { Icon } from "@/components/icons";
import { QuestionCard } from "@/components/question-card";
import { MathText } from "@/components/math-text";
import { Modal, Notice, SectionHeader, Spinner, SubjectDot, Tabs, Toggle } from "@/components/ui";

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

type PreviewMode = "paper" | "mock";

/**
 * Renders a single question exactly as a student sees it — either on a
 * generated / real Paper (`QuestionCard`) or inside the CBT Mock runner.
 */
export function QuestionPreviewSurface({
  question,
  initialMode = "paper",
}: {
  question: Question;
  initialMode?: PreviewMode;
}) {
  const [mode, setMode] = useState<PreviewMode>(initialMode);
  const [showAnswer, setShowAnswer] = useState(true);
  const [mockAnswer, setMockAnswer] = useState<string>("");
  const [mockMarked, setMockMarked] = useState(false);

  // Reset interactive CBT preview state when switching to a different question.
  useEffect(() => {
    setMockAnswer("");
    setMockMarked(false);
  }, [question.id]);

  const marking = MARKING["2025_2026"];
  const accent = SUBJECT_ACCENT[question.subject]?.color;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          value={mode}
          onChange={setMode}
          tabs={[
            { id: "paper", label: "Paper view", icon: "file" },
            { id: "mock", label: "Mock CBT view", icon: "timer" },
          ]}
        />
        {mode === "paper" ? (
          <div className="flex items-center gap-2 text-xs">
            <span className="muted">Show answer &amp; solution</span>
            <Toggle checked={showAnswer} onChange={setShowAnswer} label="Show answer & solution" size="sm" />
          </div>
        ) : (
          <span className="text-[11px] muted">
            Interactive CBT preview · Official answer: <strong style={{ color: "var(--success)" }}>{question.correct_answer}</strong>
          </span>
        )}
      </div>

      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-[11px] muted"
        style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}
      >
        <span className="font-mono font-semibold" style={{ color: "var(--fg)" }}>{question.id}</span>
        <span>·</span>
        <span className="flex items-center gap-1">
          <SubjectDot subject={question.subject} /> {question.subject}
        </span>
        <span>·</span>
        <span>
          {question.year} · {question.session}
          {question.exam_date ? ` · ${question.exam_date}` : ""}
          {question.shift ? ` · ${question.shift}` : ""}
        </span>
        {question.source_ref ? (
          <>
            <span>·</span>
            <span className="truncate">{question.source_ref}</span>
          </>
        ) : null}
      </div>

      {mode === "paper" ? (
        <QuestionCard
          key={`${question.id}-${showAnswer ? "ans" : "blank"}`}
          question={question}
          index={1}
          showAnswer={showAnswer}
          defaultSolutionOpen={showAnswer}
          accent={accent}
        />
      ) : (
        <div
          className="overflow-hidden rounded-2xl border"
          style={{ borderColor: "var(--border)", backgroundColor: "var(--bg)" }}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs"
            style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}
          >
            <div className="flex items-center gap-2 font-semibold">
              <span className="grid h-6 w-6 place-items-center rounded-md bg-brand-600 text-[10px] font-bold text-white">
                FYJ
              </span>
              <span>JEE Main Mock CBT (Preview)</span>
            </div>
            <span className="font-mono text-xs font-bold tabular">02:59:45</span>
          </div>

          <div className="wm mx-auto w-full max-w-3xl px-4 py-4 sm:px-6 sm:py-5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="badge badge-primary">Question 1 of 75</span>
              <span className="badge">{question.type === "MCQ" ? "MCQ" : "Numerical"}</span>
              <span className="badge">{question.subject}</span>
              <span className="badge max-w-full truncate">{question.chapter}</span>
              <span className="badge" style={{ color: "var(--success)" }}>
                +{question.type === "MCQ" ? marking.mcqCorrect : marking.numericalCorrect}
              </span>
              <span className="badge" style={{ color: "var(--danger)" }}>
                {question.type === "MCQ" ? marking.mcqWrong : marking.numericalWrong}
              </span>
              {mockMarked && (
                <span className="badge badge-primary">
                  <Icon name="bookmark" size={10} /> Marked
                </span>
              )}
            </div>

            <div className="mt-4 text-[15px] leading-relaxed sm:text-base">
              <MathText text={question.statement_latex} as="div" />
            </div>

            {question.diagram_urls.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {question.diagram_urls.map((url) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={url}
                    src={url}
                    alt="Diagram"
                    className="max-h-64 max-w-full rounded-lg border bg-white p-1 object-contain"
                  />
                ))}
              </div>
            )}

            <div className="mt-5">
              {question.type === "MCQ" ? (
                <div className="space-y-2">
                  {OPTION_KEYS.map((key) => {
                    const text = question.options_json?.[key];
                    if (!text) return null;
                    const selected = mockAnswer === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setMockAnswer(selected ? "" : key)}
                        className="flex min-h-[48px] w-full min-w-0 items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-sm transition-colors"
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
                  <label className="label" htmlFor={`preview-num-${question.id}`}>
                    Your answer (numerical value)
                  </label>
                  <input
                    id={`preview-num-${question.id}`}
                    className="input font-mono text-base sm:text-lg"
                    inputMode="decimal"
                    placeholder="e.g. 42"
                    value={mockAnswer}
                    onChange={(e) => setMockAnswer(e.target.value)}
                  />
                  <p className="mt-1.5 text-[11px] muted">
                    Enter the value as per NTA instructions (nearest integer).
                  </p>
                </div>
              )}
            </div>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5"
            style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setMockMarked((v) => !v)}
              >
                <Icon name="bookmark" size={14} /> {mockMarked ? "Unmark" : "Mark for review"}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMockAnswer("")}>
                Clear
              </button>
            </div>
            <span className="text-[11px] muted">Preview mode — nothing is recorded</span>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Standalone admin lookup card: type a Question ID (e.g. PHY-CAP-042) or any
 * phrase from the question to inspect how it renders in Papers & Mock CBT.
 */
export function QuestionPreviewCard() {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [results, setResults] = useState<Question[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 280);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!debounced) {
      setResults([]);
      setSelectedId(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    adminSearchQuestions({ search: debounced, page: 0, pageSize: 12 })
      .then((res) => {
        if (cancelled) return;
        const lower = debounced.toLowerCase();
        const sorted = [...res.rows].sort((a, b) => {
          const aExact = a.id.toLowerCase() === lower ? 0 : a.id.toLowerCase().startsWith(lower) ? 1 : 2;
          const bExact = b.id.toLowerCase() === lower ? 0 : b.id.toLowerCase().startsWith(lower) ? 1 : 2;
          return aExact - bExact;
        });
        setResults(sorted);
        setSelectedId((prev) => (sorted.some((r) => r.id === prev) ? prev : (sorted[0]?.id ?? null)));
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not search questions.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  const selected = useMemo(
    () => results.find((r) => r.id === selectedId) ?? results[0] ?? null,
    [results, selectedId],
  );

  return (
    <section className="card space-y-4 p-5">
      <SectionHeader
        title="Preview any question"
        subtitle="Type a Question ID, chapter, or wording to inspect how it appears in Papers and the CBT Mock."
      />

      <div className="relative">
        <Icon
          name="search"
          size={15}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-60"
        />
        <input
          className="input pl-9 pr-9"
          placeholder="Type Question ID (e.g. PHY-CAP-042), chapter, or question text…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="btn btn-ghost btn-sm absolute right-1.5 top-1/2 -translate-y-1/2 p-1"
            onClick={() => setQuery("")}
            aria-label="Clear search"
          >
            <Icon name="x" size={14} />
          </button>
        )}
      </div>

      {loading && (
        <div className="flex items-center gap-2 py-4 text-xs muted">
          <Spinner size={14} /> Searching question bank…
        </div>
      )}

      {error && <Notice tone="danger" icon="alert">{error}</Notice>}

      {!loading && debounced && results.length === 0 && !error && (
        <p className="text-xs muted">No question matches “{debounced}”.</p>
      )}

      {results.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold muted">Matches ({results.length}):</span>
          {results.map((r) => {
            const active = r.id === selected?.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedId(r.id)}
                className="rounded-lg border px-2 py-1 font-mono text-[11px] transition-colors"
                style={{
                  borderColor: active ? "var(--primary)" : "var(--border)",
                  backgroundColor: active ? "var(--primary-soft)" : "var(--surface-2)",
                  color: active ? "var(--primary)" : "var(--fg-soft)",
                }}
              >
                {r.id}
              </button>
            );
          })}
        </div>
      )}

      {selected && <QuestionPreviewSurface question={selected} />}
    </section>
  );
}

/** Modal wrapper used when clicking Preview on a row in ManageQuestions. */
export function QuestionPreviewModal({
  question,
  onClose,
}: {
  question: Question | null;
  onClose: () => void;
}) {
  return (
    <Modal open={Boolean(question)} onClose={onClose} title={question ? `Preview · ${question.id}` : "Preview"} size="lg">
      {question ? <QuestionPreviewSurface question={question} /> : null}
    </Modal>
  );
}
