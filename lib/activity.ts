/**
 * One list for everything the student has created: generated papers and mock
 * attempts. The dashboard shows the newest few; the Activity page shows all of
 * them and lets each one be opened or deleted.
 *
 * Papers and attempts live in different tables and stores, so "recent" only
 * means anything once they are merged on `created_at` — sorting each list and
 * then concatenating would put every paper above every mock.
 */
import type { GeneratedPaper, MockAttempt } from "./types";

export type ActivityKind = "paper" | "mock";
export type ActivityFilter = "all" | ActivityKind;

export interface ActivityEntry {
  kind: ActivityKind;
  id: string;
  title: string;
  created_at: string;
  /** The number that tells you what it was: questions in a paper, marks in a mock. */
  detail: string;
  /** Second line: scope for a paper, accuracy for a mock. */
  sub: string;
  href: string;
}

export function paperEntry(paper: GeneratedPaper): ActivityEntry {
  const count = paper.question_ids?.length ?? 0;
  return {
    kind: "paper",
    id: paper.id,
    title: paper.title,
    created_at: paper.created_at,
    detail: `${count} question${count === 1 ? "" : "s"}`,
    sub: paper.subject_scope,
    href: `/paper/${paper.id}`,
  };
}

export function attemptEntry(attempt: MockAttempt): ActivityEntry {
  return {
    kind: "mock",
    id: attempt.id,
    title: attempt.title,
    created_at: attempt.created_at,
    detail: `${attempt.total_marks}/${attempt.max_marks} marks`,
    sub: `Mock · ${Math.round(attempt.accuracy)}% accuracy`,
    href: `/mock/report/${attempt.id}`,
  };
}

function timeOf(entry: { created_at: string }): number {
  const t = new Date(entry.created_at).getTime();
  return Number.isFinite(t) ? t : 0;
}

/** Newest first, across both kinds. */
export function mergeActivity(papers: GeneratedPaper[], attempts: MockAttempt[]): ActivityEntry[] {
  return [
    ...papers.map(paperEntry),
    ...attempts.map(attemptEntry),
  ].sort((a, b) => timeOf(b) - timeOf(a));
}

export function filterActivity(entries: ActivityEntry[], filter: ActivityFilter): ActivityEntry[] {
  return filter === "all" ? entries : entries.filter((entry) => entry.kind === filter);
}

/** Counts for the filter tabs. */
export function activityCounts(entries: ActivityEntry[]): Record<ActivityFilter, number> {
  return {
    all: entries.length,
    paper: entries.filter((e) => e.kind === "paper").length,
    mock: entries.filter((e) => e.kind === "mock").length,
  };
}
