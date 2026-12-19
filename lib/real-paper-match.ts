import { remainingSeconds } from "./mock";
import type { GeneratedPaper, MockAttempt, MockState } from "./types";

function norm(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/**
 * Matches titles saved for a specific real JEE Main date & shift paper, e.g.:
 * - "JEE Main 28 Jan 2026 · Evening"
 * - "JEE Main 28 Jan 2026 · Evening · 74/75"
 * - "JEE Main 28 Jan 2026 · Evening · full replica"
 * - "JEE Main 28 Jan 2026 · Evening · 74/75 real questions"
 *
 * Chapter-selected papers and Sunday mocks never use this title prefix, so they
 * are never matched and always generate fresh random questions.
 */
export function isRealPaperTitleForDate(title: string, label: string): boolean {
  const cleanTitle = norm(title);
  const prefix = norm(`JEE Main ${label}`);
  if (!cleanTitle || !prefix) return false;
  return cleanTitle === prefix || cleanTitle.startsWith(`${prefix} · `);
}

export function findSavedRealPaper(
  papers: GeneratedPaper[],
  label: string,
  expectedTotal?: number,
): GeneratedPaper | null {
  const matches = papers.filter(
    (paper) => paper.mode === "real_paper" && isRealPaperTitleForDate(paper.title, label),
  );
  if (!matches.length) return null;
  if (typeof expectedTotal === "number" && expectedTotal > 0) {
    const completeMatch = matches.find((paper) => paper.question_ids.length >= expectedTotal);
    return completeMatch ?? null;
  }
  return matches[0];
}

export function findMatchingActiveRealMock(
  active: MockState | null,
  label: string,
  now = Date.now(),
): MockState | null {
  if (!active) return null;
  if (remainingSeconds(active, now) <= 0) return null;
  return isRealPaperTitleForDate(active.title, label) ? active : null;
}

export function findSavedRealAttempt(attempts: MockAttempt[], label: string): MockAttempt | null {
  return attempts.find((attempt) => isRealPaperTitleForDate(attempt.title, label)) ?? null;
}
