"use client";

import type { Question } from "@/lib/types";
import { MathText } from "../math-text";

/**
 * Off-screen A4 documents used as the source for PDF exports.
 * Styling is deliberately plain inline CSS (no CSS variables / color-mix) so
 * html2canvas can rasterise it reliably.
 */

const MUTED = "#475569";
const INK = "#0f172a";

function DocHeader({
  title,
  subtitle,
  meta,
  instructions,
}: {
  title: string;
  subtitle: string;
  meta: string[];
  instructions?: string[];
}) {
  return (
    <div data-pdf-header style={{ marginBottom: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: `2px solid ${INK}`, paddingBottom: 10 }}>
        <div>
          <div style={{ fontSize: 9, letterSpacing: 1.4, textTransform: "uppercase", color: MUTED, fontWeight: 700 }}>
            JEE Main Paper 1 · Previous Year Questions
          </div>
          <h1 style={{ fontSize: 19, fontWeight: 800, margin: "4px 0 2px", color: INK, fontFamily: "ui-sans-serif, system-ui, sans-serif" }}>
            {title}
          </h1>
          <div style={{ fontSize: 10.5, color: MUTED }}>{subtitle}</div>
        </div>
        <div style={{ textAlign: "right", fontSize: 9.5, color: MUTED, lineHeight: 1.5 }}>
          {meta.map((m) => (
            <div key={m}>{m}</div>
          ))}
        </div>
      </div>
      {instructions && instructions.length > 0 && (
        <div style={{ marginTop: 10, border: `1px solid #cbd5e1`, borderRadius: 4, padding: "8px 10px", fontSize: 9.5, color: MUTED, lineHeight: 1.55 }}>
          <strong style={{ color: INK }}>Instructions</strong>
          <ol style={{ margin: "4px 0 0 14px", padding: 0 }}>
            {instructions.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function Options({ question }: { question: Question }) {
  if (question.type !== "MCQ") {
    return (
      <div style={{ marginTop: 4, fontSize: 10, color: MUTED }}>
        Numerical value: ______________
      </div>
    );
  }
  const keys = ["A", "B", "C", "D"] as const;
  const options = keys.map((k) => ({ k, text: question.options_json?.[k] })).filter((o) => o.text);
  const twoCol = options.every((o) => (o.text?.length ?? 0) < 48);

  return (
    <div style={{ marginTop: 4, display: "grid", gridTemplateColumns: twoCol ? "1fr 1fr" : "1fr", columnGap: 16, rowGap: 3 }}>
      {options.map((o) => (
        <div key={o.k} style={{ display: "flex", gap: 6, fontSize: 11.5 }}>
          <span style={{ fontWeight: 700, width: 14, flexShrink: 0 }}>({o.k})</span>
          <span style={{ minWidth: 0 }}>
            <MathText text={o.text!} />
          </span>
        </div>
      ))}
    </div>
  );
}

function Diagrams({ question }: { question: Question }) {
  if (!question.diagram_urls.length) return null;
  return (
    <div style={{ marginTop: 6, display: "flex", gap: 8, flexWrap: "wrap" }}>
      {question.diagram_urls.map((url) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={url} src={url} alt="" crossOrigin="anonymous" style={{ maxHeight: 150, maxWidth: 300, objectFit: "contain" }} />
      ))}
    </div>
  );
}

function QuestionBlock({
  question,
  index,
  withSolution,
  withAnswer,
}: {
  question: Question;
  index: number;
  withSolution: boolean;
  withAnswer: boolean;
}) {
  return (
    <div data-pdf-block style={{ marginBottom: 13, breakInside: "avoid" }}>
      <div style={{ display: "flex", gap: 8 }}>
        <span style={{ fontWeight: 700, width: 20, flexShrink: 0 }}>{index}.</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 8.5, color: MUTED, letterSpacing: 0.3, textTransform: "uppercase", marginBottom: 2 }}>
            {question.subject} · {question.chapter}
            {question.diagram_status === "missing_original" ? " · [original diagram unavailable]" : ""}
          </div>
          <div style={{ fontSize: 11.5, lineHeight: 1.5 }}>
            <MathText text={question.statement_latex} />
          </div>
          <Diagrams question={question} />
          {!withSolution && <Options question={question} />}
          {withSolution && withAnswer && question.solution_status?.startsWith("ai_") && (
            <div style={{ marginTop: 4, fontSize: 7.5, color: MUTED, letterSpacing: 0.3, textTransform: "uppercase" }}>
              AI-written solution · verified against the official answer key
            </div>
          )}
          {withAnswer && (
            <div style={{ marginTop: 4, fontSize: 10.5 }}>
              <strong>Answer:</strong>{" "}
              {question.type === "MCQ" ? (
                <strong>{question.correct_answer}</strong>
              ) : (
                <MathText text={question.correct_answer} />
              )}
            </div>
          )}
          {withSolution && (
            <div
              style={{
                marginTop: 6,
                borderLeft: `3px solid #cbd5e1`,
                paddingLeft: 9,
                paddingTop: 2,
                paddingBottom: 2,
                fontSize: 10.5,
                color: "#1e293b",
                lineHeight: 1.55,
              }}
            >
              {question.solution_latex ? (
                <MathText text={question.solution_latex} />
              ) : (
                <span style={{ color: MUTED }}>No worked solution available in the source.</span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function PaperPdfDocs({
  paperTitle,
  modeLabel,
  subjectScope,
  questions,
  generatedAt,
  markingLabel,
}: {
  paperTitle: string;
  modeLabel: string;
  subjectScope: string;
  questions: Question[];
  generatedAt: string;
  markingLabel: string;
}) {
  const totalMarks = questions.length * 4;
  const meta = [
    `${questions.length} questions`,
    `${totalMarks} marks`,
    subjectScope,
    `Generated ${generatedAt}`,
  ];

  const instructions = [
    `This paper contains ${questions.length} previous-year questions drawn exclusively from your selected chapters.`,
    `Each question carries 4 marks. Marking scheme: ${markingLabel}.`,
    "All questions are reproduced verbatim from official JEE Main papers. Options are as printed in the original.",
    "Diagrams, wherever present, are the original figures recovered from the source PDFs.",
  ];

  return (
    <>
      <div id="pdf-doc-questions" aria-hidden="true">
        <div className="pdf-page">
          <DocHeader
            title={paperTitle}
            subtitle={`${modeLabel} · Question Paper`}
            meta={meta}
            instructions={instructions}
          />
          {questions.map((q, i) => (
            <QuestionBlock key={q.id} question={q} index={i + 1} withSolution={false} withAnswer={false} />
          ))}
          <div data-pdf-block style={{ marginTop: 16, fontSize: 9, color: MUTED, textAlign: "center" }}>
            — End of question paper —
          </div>
        </div>
      </div>

      <div id="pdf-doc-key" aria-hidden="true">
        <div className="pdf-page">
          <DocHeader
            title={paperTitle}
            subtitle="Official Answer Key"
            meta={[`${questions.length} questions`, subjectScope, `Generated ${generatedAt}`]}
          />
          <div
            data-pdf-block
            style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "10px 18px", fontSize: 11 }}
          >
            {questions.map((q, i) => (
              <div key={q.id} style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px dotted #cbd5e1", paddingBottom: 3 }}>
                <span style={{ color: MUTED }}>Q{i + 1}</span>
                <span style={{ fontWeight: 700 }}>{q.correct_answer}</span>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 18, fontSize: 9, color: MUTED }}>
            Numerical answers are the official values; follow NTA rounding instructions when answering.
          </div>
        </div>
      </div>

      <div id="pdf-doc-solutions" aria-hidden="true">
        <div className="pdf-page">
          <DocHeader
            title={paperTitle}
            subtitle="Detailed Solutions"
            meta={[`${questions.length} solutions`, subjectScope, `Generated ${generatedAt}`]}
          />
          {questions.some((q) => q.solution_status?.startsWith("ai_")) && (
            <div data-pdf-block style={{ marginBottom: 10, fontSize: 8.5, color: MUTED }}>
              Some solutions were written by AI and cross-checked against the official answer key — each such
              solution is labelled in its header.
            </div>
          )}
          {questions.map((q, i) => (
            <QuestionBlock key={q.id} question={q} index={i + 1} withSolution withAnswer />
          ))}
        </div>
      </div>
    </>
  );
}
