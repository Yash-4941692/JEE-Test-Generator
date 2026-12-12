"use client";

import type { Question } from "@/lib/types";
import { MathText } from "../math-text";
import { paperSections, sectionRangeLabel, SUBJECT_ACCENT, type PaperSection } from "@/lib/sections";

/**
 * The three printable documents. They are mounted off-screen so the print
 * engine has real, already-typeset DOM to snapshot; `lib/pdf/export.ts` copies
 * the requested document into a print root and opens the browser dialog.
 *
 * All typography lives in `globals.css` under "printable documents" so the
 * spacing can be tuned without touching markup.
 */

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
    <header className="pdf-head">
      <div className="pdf-head-kicker">FuxWithJEE · JEE Main Paper 1 · Previous Year Questions</div>
      <div className="pdf-head-row">
        <div>
          <h1 className="pdf-head-title">{title}</h1>
          <div className="pdf-head-sub">{subtitle}</div>
        </div>
        <div className="pdf-head-meta">
          {meta.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      </div>
      {instructions && instructions.length > 0 && (
        <div className="pdf-note">
          <strong>Instructions</strong>
          <ol>
            {instructions.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ol>
        </div>
      )}
    </header>
  );
}

function Options({ question }: { question: Question }) {
  if (question.type !== "MCQ") {
    return <div className="pdf-numerical">Numerical value: ______________</div>;
  }

  const keys = ["A", "B", "C", "D"] as const;
  const options = keys.map((k) => ({ k, text: question.options_json?.[k] })).filter((o) => o.text);
  const twoCol = options.every((o) => (o.text?.length ?? 0) < 52);

  return (
    <div className="pdf-options" data-cols={twoCol ? "2" : "1"}>
      {options.map((o) => (
        <div key={o.k} className="pdf-option">
          <span className="pdf-option-key">({o.k})</span>
          <span className="pdf-option-text">
            <MathText text={o.text!} />
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Section band for the printed paper — same three sections as the screen, in
 * plain ink so it still prints legibly on a black-and-white printer.
 */
function PdfSectionHead<T>({ section }: { section: PaperSection<T> }) {
  const accent = SUBJECT_ACCENT[section.subject] ?? SUBJECT_ACCENT.Physics;
  return (
    <div className="pdf-section-head" data-pdf-block style={{ borderBottomColor: accent.color }}>
      <span className="pdf-section-letter" style={{ backgroundColor: accent.color }}>
        {section.letter}
      </span>
      <span className="pdf-section-name">{section.subject}</span>
      <span className="pdf-section-meta">
        {section.items.length} questions · {sectionRangeLabel(section)}
      </span>
    </div>
  );
}

function Diagrams({ question }: { question: Question }) {
  if (!question.diagram_urls.length) return null;
  return (
    <div className="pdf-diagrams">
      {question.diagram_urls.map((url) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={url} src={url} alt="" crossOrigin="anonymous" />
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
    <section className="pdf-q" data-pdf-block>
      <div className="pdf-q-head">
        <span className="pdf-q-num">{index}</span>
        <span className="pdf-q-meta">
          {question.subject} · {question.chapter}
          {question.diagram_status === "missing_original" ? " · [original diagram unavailable]" : ""}
        </span>
        <span className="pdf-q-type">{question.type === "MCQ" ? "MCQ" : "Numerical"}</span>
      </div>

      <div className="pdf-q-text">
        <MathText text={question.statement_latex} />
      </div>

      <Diagrams question={question} />

      {withSolution && withAnswer && question.solution_status?.startsWith("ai_") && (
        <div className="pdf-badge">
          {question.solution_status === "ai_confirmed"
            ? "AI-written solution · confirmed by a student, checked against the official answer key"
            : "AI-written solution · verified against the official answer key"}
        </div>
      )}

      {!withSolution && <Options question={question} />}

      {withAnswer && (
        <div className="pdf-answer">
          <strong>Answer:</strong>{" "}
          {question.type === "MCQ" ? <strong>{question.correct_answer}</strong> : <MathText text={question.correct_answer} />}
        </div>
      )}

      {withSolution && (
        <div className="pdf-solution">
          {question.solution_latex ? (
            <MathText text={question.solution_latex} />
          ) : (
            <span className="pdf-muted">No worked solution available in the source.</span>
          )}
        </div>
      )}
    </section>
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
  const sections = paperSections(questions);
  const meta = [`${questions.length} questions`, `${totalMarks} marks`, subjectScope, `Generated ${generatedAt}`];

  const instructions = [
    `This paper contains ${questions.length} previous-year questions drawn exclusively from your selected chapters.`,
    `The paper has ${sections.length} section${sections.length === 1 ? "" : "s"}: ${sections
      .map((section) => `Section ${section.letter} ${section.subject} (${section.items.length})`)
      .join(", ")}. Numbering runs straight through.`,
    `Each question carries 4 marks. Marking scheme: ${markingLabel}.`,
    "All questions are reproduced verbatim from official JEE Main papers. Options are as printed in the original.",
    "Diagrams, wherever present, are the original figures recovered from the source PDFs.",
  ];

  return (
    <>
      <div id="pdf-doc-questions" className="pdf-doc" aria-hidden="true">
        <div className="pdf-page">
          <DocHeader
            title={paperTitle}
            subtitle={`${modeLabel} · Question Paper`}
            meta={meta}
            instructions={instructions}
          />
          <div className="pdf-q-list">
            {sections.map((section) => (
              <div key={section.letter}>
                <PdfSectionHead section={section} />
                {section.items.map((q, i) => (
                  <QuestionBlock
                    key={q.id}
                    question={q}
                    index={section.firstNumber + i}
                    withSolution={false}
                    withAnswer={false}
                  />
                ))}
              </div>
            ))}
          </div>
          <div className="pdf-endnote">— End of question paper · {questions.length} questions · {totalMarks} marks —</div>
        </div>
      </div>

      <div id="pdf-doc-key" className="pdf-doc" aria-hidden="true">
        <div className="pdf-page">
          <DocHeader
            title={paperTitle}
            subtitle="Official Answer Key"
            meta={[`${questions.length} questions`, subjectScope, `Generated ${generatedAt}`]}
          />
          {sections.map((section) => (
            <div key={section.letter} data-pdf-block>
              <div className="pdf-key-head">
                <span className="pdf-section-letter" style={{ backgroundColor: (SUBJECT_ACCENT[section.subject] ?? SUBJECT_ACCENT.Physics).color }}>
                  {section.letter}
                </span>
                <strong>{section.subject}</strong>
                <span className="pdf-muted">{sectionRangeLabel(section)}</span>
              </div>
              <div className="pdf-key-grid">
                {section.items.map((q, i) => (
                  <div key={q.id} className="pdf-key-cell">
                    <span className="pdf-muted">Q{section.firstNumber + i}</span>
                    <strong>{q.correct_answer}</strong>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="pdf-endnote">
            Numerical answers are the official values; follow NTA rounding instructions when answering.
          </div>
        </div>
      </div>

      <div id="pdf-doc-solutions" className="pdf-doc" aria-hidden="true">
        <div className="pdf-page">
          <DocHeader
            title={paperTitle}
            subtitle="Detailed Solutions"
            meta={[`${questions.length} solutions`, subjectScope, `Generated ${generatedAt}`]}
          />
          {questions.some((q) => q.solution_status?.startsWith("ai_")) && (
            <div className="pdf-note">
              Some solutions were written by AI and cross-checked against the official answer key; those labelled
              “confirmed by a student” were also read and approved by a student before being kept.
            </div>
          )}
          <div className="pdf-q-list">
            {sections.map((section) => (
              <div key={section.letter}>
                <PdfSectionHead section={section} />
                {section.items.map((q, i) => (
                  <QuestionBlock key={q.id} question={q} index={section.firstNumber + i} withSolution withAnswer />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
