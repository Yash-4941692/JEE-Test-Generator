"use client";

import { useState } from "react";
import { MathText } from "./math-text";
import { AiSolution } from "./ai-solution";
import { Icon } from "./icons";
import { cn } from "@/lib/utils";
import { isBonusAnswer } from "@/lib/scoring";
import type { Question, QuestionResult } from "@/lib/types";

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

function difficultyClass(difficulty: string): string {
  if (difficulty === "Easy") return "badge-success";
  if (difficulty === "Hard") return "badge-danger";
  return "badge-warn";
}

/**
 * Question papers never reveal the source year/session — a student practising a
 * "2024 Paper 1" clone should not be able to look up the answer by exam date.
 * The year, date and shift stay in the database for analytics and admin views.
 */
export function SourceBadge({ question }: { question: Question; compact?: boolean }) {
  return (
    <span className="badge badge-primary">
      <Icon name="book" size={10} />
      {question.chapter}
    </span>
  );
}

export function QuestionCard({
  question,
  index,
  showAnswer = false,
  result,
  selectedAnswer,
  defaultSolutionOpen = false,
  compact = false,
  accent,
}: {
  question: Question;
  index: number;
  showAnswer?: boolean;
  result?: QuestionResult;
  selectedAnswer?: string | null;
  defaultSolutionOpen?: boolean;
  compact?: boolean;
  /** Left rule in the section's colour, so a card still shows which section it belongs to. */
  accent?: string;
}) {
  const [solutionOpen, setSolutionOpen] = useState(defaultSolutionOpen);
  const chosen = result?.selected_answer ?? selectedAnswer ?? null;
  const isMcq = question.type === "MCQ";

  return (
    <article
      // `wm` paints the site mark over this card and nothing else: statement,
      // options, diagram and solution all sit under it, and there is no element
      // to delete because it is a pseudo-element of the card.
      className={cn("card wm min-w-0 p-4 sm:p-5", compact && "p-3.5")}
      id={`q-${question.id}`}
      style={accent ? { borderLeftWidth: 3, borderLeftColor: accent } : undefined}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className="grid h-6 min-w-6 place-items-center rounded-md px-1.5 text-xs font-bold tabular"
          style={{ backgroundColor: "var(--surface-3)", color: "var(--fg-soft)" }}
        >
          {index}
        </span>
        <SourceBadge question={question} />
        <span className="badge">{question.subject}</span>
        <span className="badge">{question.type === "MCQ" ? "MCQ" : "Numerical"}</span>
        <span className={cn("badge", difficultyClass(question.difficulty))}>{question.difficulty}</span>
        {isBonusAnswer(question.correct_answer) && (
          <span
            className="badge badge-warn"
            title="Withdrawn by the paper: full marks were awarded to every candidate, so no answer is wrong"
          >
            <Icon name="info" size={10} /> Bonus
          </span>
        )}
        {question.diagram_status === "missing_original" && (
          <span className="badge badge-warn" title="The original diagram could not be recovered from the source PDF">
            <Icon name="alert" size={10} /> Diagram missing
          </span>
        )}
        {result && (
          <span
            className={cn(
              "badge ml-auto",
              result.status === "correct" ? "badge-success" : result.status === "incorrect" ? "badge-danger" : "badge",
            )}
          >
            {result.status === "correct" ? "Correct" : result.status === "incorrect" ? "Incorrect" : "Unattempted"}
            {result.marks_awarded !== 0 && ` · ${result.marks_awarded > 0 ? "+" : ""}${result.marks_awarded}`}
          </span>
        )}
      </div>

      {question.concept_cluster ? (
        // The chapter is already a badge above; only the concept adds anything here.
        <div className="mt-2 text-[11px] muted">{question.concept_cluster}</div>
      ) : null}

      <div className="mt-2.5 text-[15px] leading-relaxed">
        <MathText text={question.statement_latex} as="div" />
      </div>

      {question.diagram_urls.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {question.diagram_urls.map((url) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={url}
              src={url}
              alt="Question diagram"
              className="max-h-60 max-w-full rounded-lg border bg-white object-contain p-1"
              style={{ borderColor: "var(--border)" }}
              loading="lazy"
            />
          ))}
        </div>
      )}

      {isMcq ? (
        <ul className="mt-3 space-y-1.5">
          {OPTION_KEYS.map((key) => {
            const text = question.options_json?.[key];
            if (!text) return null;
            const isCorrect = showAnswer && question.correct_answer?.toUpperCase() === key;
            const isChosen = chosen?.toUpperCase() === key;
            return (
              <li
                key={key}
                className="flex items-start gap-2.5 rounded-lg border px-2.5 py-2 text-sm sm:py-1.5"
                style={{
                  borderColor: isCorrect ? "var(--success)" : isChosen ? "var(--primary)" : "var(--border)",
                  backgroundColor: isCorrect
                    ? "var(--success-soft)"
                    : isChosen
                      ? "var(--primary-soft)"
                      : "transparent",
                }}
              >
                <span
                  className="mt-[1px] grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[11px] font-bold"
                  style={{
                    borderColor: isCorrect ? "var(--success)" : "var(--border-strong)",
                    color: isCorrect ? "var(--success)" : "var(--fg-soft)",
                  }}
                >
                  {key}
                </span>
                <span className="min-w-0 flex-1 overflow-x-auto py-0.5 scrollbar-none">
                  <MathText text={text} />
                </span>
                {isCorrect && <Icon name="check" size={14} className="mt-0.5" style={{ color: "var(--success)" }} />}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="mt-3 flex items-center gap-2 text-sm">
          <span className="badge">Numerical answer</span>
          {showAnswer ? (
            <span className="font-semibold" style={{ color: "var(--success)" }}>
              <MathText text={question.correct_answer} />
            </span>
          ) : (
            <span className="text-xs muted">Round to the nearest integer, as per NTA instructions.</span>
          )}
          {chosen && showAnswer && (
            <span className="text-xs muted">Your answer: <strong>{chosen}</strong></span>
          )}
        </div>
      )}

      {(showAnswer || result) && (
        <div className="mt-3">
          <button
            className="btn btn-ghost btn-sm gap-1 px-0 text-xs"
            onClick={() => setSolutionOpen((v) => !v)}
            style={{ color: "var(--primary)" }}
          >
            <Icon name={solutionOpen ? "chevronDown" : "chevronRight"} size={13} />
            {solutionOpen ? "Hide solution" : "Show step-by-step solution"}
          </button>
          {solutionOpen && (
            <div
              className="mt-2.5 rounded-lg border p-3.5 sm:p-4 text-sm leading-relaxed"
              style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}
            >
              {showAnswer &&
                (isBonusAnswer(question.correct_answer) ? (
                  <p className="mb-2 text-xs font-semibold" style={{ color: "var(--warn)" }}>
                    Bonus question — withdrawn by the paper, so full marks went to everyone and no answer is wrong.
                  </p>
                ) : (
                  <p className="mb-2 text-xs font-semibold" style={{ color: "var(--success)" }}>
                    Correct answer: {question.type === "MCQ" ? question.correct_answer : <MathText text={question.correct_answer} />}
                  </p>
                ))}
              {question.solution_latex && question.solution_status === "official" ? (
                <MathText text={question.solution_latex} as="div" className="ai-solution-body" />
              ) : (
                // No printed solution in the source: write one on demand, verified
                // against the official answer key. A stored AI solution comes back
                // from the server with its vote buttons, so every reader gets asked.
                <AiSolution
                  questionId={question.id}
                  officialAnswer={question.correct_answer}
                  initialSolution={question.solution_latex?.trim() ? question.solution_latex : undefined}
                />
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
