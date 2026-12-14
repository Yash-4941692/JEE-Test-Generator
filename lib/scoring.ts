import {
  MARKING,
  type MarkingPattern,
  type MockAttempt,
  type Question,
  type QuestionResult,
  type Subject,
  type SubjectScore,
  SUBJECTS,
} from "./types";
import { sum } from "./utils";

export function marksFor(
  type: Question["type"],
  pattern: MarkingPattern,
  status: "correct" | "incorrect",
): number {
  const m = MARKING[pattern];
  if (type === "MCQ") return status === "correct" ? m.mcqCorrect : m.mcqWrong;
  return status === "correct" ? m.numericalCorrect : m.numericalWrong;
}

/**
 * A bonus question is one the paper withdrew: NTA awarded its marks to every
 * candidate, so there is no correct option to mark against. The answer key
 * literally says "Bonus" in the imported data (28 questions in this bank).
 *
 * Everything downstream has to know that, because the obvious behaviours are all
 * wrong for one: comparing a student's "C" against the word "Bonus" marks it
 * wrong, and the letter-stripping in the solution checker reads "BONUS" as an
 * answer of "B", so a model that answered B was "verified" against nothing.
 */
export function isBonusAnswer(correct: string | null | undefined): boolean {
  const value = normalizeAnswer(correct);
  if (!value) return false;
  return /^(BONUS|BONUSQUESTION|DROPPED|DROPPEDQUESTION|ALL|ALLCORRECT|ANY|\*|—|-+)$/.test(value);
}

export function normalizeAnswer(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).trim().toUpperCase().replace(/\s+/g, "");
}

/** Numerical answers are compared numerically when both sides parse as numbers. */
export function answerMatches(given: string | null | undefined, correct: string): boolean {
  const a = normalizeAnswer(given);
  const b = normalizeAnswer(correct);
  if (!a) return false;
  if (a === b) return true;

  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) {
    return Math.abs(na - nb) <= 1e-6 * Math.max(1, Math.abs(nb));
  }
  return false;
}

export function evaluateQuestion(
  question: Question,
  selected: string | null,
  pattern: MarkingPattern,
): QuestionResult {
  const answered = selected !== null && selected !== undefined && String(selected).trim() !== "";
  // A withdrawn question cannot be answered wrongly: the paper gave everyone the
  // marks, so the result is a credit whatever the student clicked — including
  // nothing, which is what NTA does for a dropped question.
  const bonus = isBonusAnswer(question.correct_answer);
  const correct = bonus || (answered && answerMatches(selected, question.correct_answer));
  const status: QuestionResult["status"] = bonus ? "correct" : !answered ? "unattempted" : correct ? "correct" : "incorrect";

  return {
    question_id: question.id,
    subject: question.subject,
    chapter: question.chapter,
    concept_cluster: question.concept_cluster,
    type: question.type,
    difficulty: question.difficulty,
    selected_answer: answered ? String(selected) : null,
    correct_answer: question.correct_answer,
    status,
    marks_awarded: status === "unattempted" ? 0 : marksFor(question.type, pattern, status as "correct" | "incorrect"),
    year: question.year,
    session: question.session,
    ...(bonus ? { bonus: true } : {}),
  };
}

export interface AttemptSummary {
  total_marks: number;
  max_marks: number;
  correct: number;
  incorrect: number;
  unattempted: number;
  accuracy: number;
  subject_scores: Record<Subject, SubjectScore>;
  question_results: QuestionResult[];
}

export function summarizeAttempt(
  questions: Question[],
  answers: Record<string, string | null>,
  pattern: MarkingPattern,
  isPartial: boolean,
): AttemptSummary {
  const results = questions.map((q) => evaluateQuestion(q, answers[q.id] ?? null, pattern));

  const subjectScores = {} as Record<Subject, SubjectScore>;
  for (const subject of SUBJECTS) {
    const rs = results.filter((r) => r.subject === subject);
    const attempted = rs.filter((r) => r.status !== "unattempted").length;
    subjectScores[subject] = {
      score: sum(rs.map((r) => r.marks_awarded)),
      max: rs.length * 4,
      correct: rs.filter((r) => r.status === "correct").length,
      incorrect: rs.filter((r) => r.status === "incorrect").length,
      unattempted: rs.length - attempted,
    };
  }

  const attempted = results.filter((r) => r.status !== "unattempted").length;
  const correct = results.filter((r) => r.status === "correct").length;
  const incorrect = results.filter((r) => r.status === "incorrect").length;

  return {
    total_marks: sum(results.map((r) => r.marks_awarded)),
    max_marks: isPartial ? questions.length * 4 : MARKING[pattern].total,
    correct,
    incorrect,
    unattempted: results.length - attempted,
    accuracy: attempted ? Math.round((correct / attempted) * 100) : 0,
    subject_scores: subjectScores,
    question_results: results,
  };
}

/**
 * Chapter performance, mock by mock.
 *
 * Analytics used to add every attempt together, which mixed two different exams
 * into one number ("attempted 5, correct 3" across a 2024 and a 2026 mock). Two
 * attempts are two different exams: what a student needs is the same chapter
 * side by side, and whether it moved up or down since the previous mock.
 *
 * `points[i]` lines up with `attempts[i]`; a chapter that was not part of that
 * attempt is `null`, never a zero.
 */
export interface ChapterPoint {
  attempt_id: string;
  attempted: number;
  correct: number;
  incorrect: number;
  accuracy: number;
}

export interface ChapterSeries {
  subject: Subject;
  chapter: string;
  points: Array<ChapterPoint | null>;
  /** Accuracy of the most recent attempt that actually asked this chapter. */
  latest: number | null;
  /** Percentage-point change from the previous such attempt (null when there is no second one). */
  delta: number | null;
}

/** `attempts` must be chronological (oldest first). */
export function chapterSeries(attempts: MockAttempt[]): ChapterSeries[] {
  const order: string[] = [];
  const byKey = new Map<string, ChapterSeries>();

  attempts.forEach((attempt, index) => {
    const perChapter = new Map<string, ChapterPoint>();
    for (const r of attempt.question_results ?? []) {
      const key = `${r.subject}::${r.chapter}`;
      const point =
        perChapter.get(key) ??
        ({ attempt_id: attempt.id, attempted: 0, correct: 0, incorrect: 0, accuracy: 0 } as ChapterPoint);
      if (r.status === "correct") {
        point.correct += 1;
        point.attempted += 1;
      } else if (r.status === "incorrect") {
        point.incorrect += 1;
        point.attempted += 1;
      }
      perChapter.set(key, point);
    }

    for (const [key, point] of perChapter) {
      point.accuracy = point.attempted ? Math.round((point.correct / point.attempted) * 100) : 0;
      let series = byKey.get(key);
      if (!series) {
        const [subject, ...rest] = key.split("::");
        series = {
          subject: subject as Subject,
          chapter: rest.join("::"),
          points: new Array(attempts.length).fill(null),
          latest: null,
          delta: null,
        };
        byKey.set(key, series);
        order.push(key);
      }
      series.points[index] = point;
    }
  });

  return order.map((key) => {
    const series = byKey.get(key)!;
    const scored = series.points.filter((p): p is ChapterPoint => Boolean(p) && (p!.attempted > 0));
    series.latest = scored.length ? scored[scored.length - 1].accuracy : null;
    series.delta = scored.length >= 2 ? scored[scored.length - 1].accuracy - scored[scored.length - 2].accuracy : null;
    return series;
  });
}

/** Chapter-wise accuracy from attempt history, lowest accuracy first. */
export interface ChapterAccuracy {
  chapter: string;
  subject: Subject;
  attempts: number;
  correct: number;
  incorrect: number;
  accuracy: number;
}

export function chapterAccuracy(attempts: MockAttempt[]): ChapterAccuracy[] {
  const map = new Map<string, ChapterAccuracy>();

  for (const attempt of attempts) {
    for (const r of attempt.question_results ?? []) {
      if (r.status === "unattempted") continue;
      const key = `${r.subject}::${r.chapter}`;
      const entry =
        map.get(key) ??
        ({ chapter: r.chapter, subject: r.subject, attempts: 0, correct: 0, incorrect: 0, accuracy: 0 } as ChapterAccuracy);
      entry.attempts += 1;
      if (r.status === "correct") entry.correct += 1;
      else entry.incorrect += 1;
      map.set(key, entry);
    }
  }

  return [...map.values()]
    .map((e) => ({ ...e, accuracy: e.attempts ? Math.round((e.correct / e.attempts) * 100) : 0 }))
    .sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts);
}

export function subjectTrend(attempts: MockAttempt[], subject: Subject): number[] {
  return attempts
    .slice()
    .reverse()
    .map((a) => a.subject_scores?.[subject]?.score ?? 0);
}
