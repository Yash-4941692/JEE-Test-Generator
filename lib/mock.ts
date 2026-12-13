import type { MockState, Question, QuestionResult, MarkingPattern, Subject } from "./types";
import { MOCK_STRUCTURE } from "./generator";
import { uid } from "./utils";

export const PALETTE = {
  notVisited: { label: "Not Visited", color: "#e2e8f0", text: "#334155", ring: "#cbd5e1" },
  notAnswered: { label: "Not Answered", color: "#dc2626", text: "#ffffff", ring: "#b91c1c" },
  answered: { label: "Answered", color: "#16a34a", text: "#ffffff", ring: "#15803d" },
  marked: { label: "Marked for Review", color: "#7c3aed", text: "#ffffff", ring: "#6d28d9" },
  answeredMarked: {
    label: "Answered & Marked for Review",
    color: "#7c3aed",
    text: "#ffffff",
    ring: "#6d28d9",
  },
} as const;

export type PaletteStatus = keyof typeof PALETTE;

export function paletteStatus(
  questionId: string,
  state: Pick<MockState, "answers" | "marked" | "visited">,
): PaletteStatus {
  const visited = state.visited?.[questionId];
  const marked = Boolean(state.marked?.[questionId]);
  const answer = state.answers?.[questionId];
  const answered = answer !== null && answer !== undefined && String(answer).trim() !== "";

  if (marked) return answered ? "answeredMarked" : "marked";
  if (answered) return "answered";
  if (visited) return "notAnswered";
  return "notVisited";
}

export function createMockState(input: {
  title: string;
  questions: Question[];
  markingPattern: MarkingPattern;
  isPartial: boolean;
  durationSec?: number;
  questionSig?: string | null;
}): MockState {
  const now = new Date().toISOString();
  return {
    id: uid(),
    title: input.title,
    started_at: now,
    duration_sec: input.durationSec ?? MOCK_STRUCTURE.durationSec,
    marking_pattern: input.markingPattern,
    is_partial: input.isPartial,
    questions: input.questions,
    question_sig: input.questionSig ?? null,
    answers: {},
    marked: {},
    visited: {},
    current_index: 0,
    updated_at: now,
  };
}

export function remainingSeconds(state: Pick<MockState, "started_at" | "duration_sec">, now = Date.now()): number {
  const started = new Date(state.started_at).getTime();
  const elapsed = Math.floor((now - started) / 1000);
  return Math.max(0, state.duration_sec - elapsed);
}

export function elapsedSeconds(state: Pick<MockState, "started_at">, now = Date.now()): number {
  const started = new Date(state.started_at).getTime();
  return Math.max(0, Math.floor((now - started) / 1000));
}

export interface ChapterStat {
  subject: Subject;
  chapter: string;
  total: number;
  correct: number;
  incorrect: number;
  unattempted: number;
  accuracy: number;
}

export function chapterStatsFromResults(results: QuestionResult[]): ChapterStat[] {
  const map = new Map<string, ChapterStat>();
  for (const r of results) {
    const key = `${r.subject}::${r.chapter}`;
    const entry =
      map.get(key) ??
      { subject: r.subject, chapter: r.chapter, total: 0, correct: 0, incorrect: 0, unattempted: 0, accuracy: 0 };
    entry.total += 1;
    if (r.status === "correct") entry.correct += 1;
    else if (r.status === "incorrect") entry.incorrect += 1;
    else entry.unattempted += 1;
    map.set(key, entry);
  }
  return [...map.values()]
    .map((e) => {
      const attempted = e.correct + e.incorrect;
      return { ...e, accuracy: attempted ? Math.round((e.correct / attempted) * 100) : 0 };
    })
    .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total);
}

export function subjectAccentClass(subject: string): string {
  if (subject === "Physics") return "badge-primary";
  if (subject === "Chemistry") return "badge-success";
  return "badge-warn";
}

export function markingSummary(pattern: MarkingPattern): string {
  return pattern === "2025_2026" ? "+4 / −1 (MCQ & Numerical)" : "+4 / −1 MCQ · +4 / 0 Numerical";
}
