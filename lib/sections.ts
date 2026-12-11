/**
 * Papers are laid out the way the real exam is: Section A Physics, Section B
 * Chemistry, Section C Mathematics — each subject a block of its own, numbered
 * continuously through the paper so the answer key and the solutions line up
 * with the question numbers.
 *
 * The generator already returns questions subject by subject, but a paper is
 * rebuilt from stored ids on every visit and that order is not guaranteed. So
 * the grouping lives here, one place, and both the on-screen paper and the three
 * PDF documents use it.
 */
import { SUBJECT_ORDER } from "./syllabus";
import type { Subject } from "./types";

/** Per-subject colours — the visible difference between the sections. */
export const SUBJECT_ACCENT: Record<Subject, { color: string; soft: string }> = {
  Physics: { color: "#4f46e5", soft: "#eef2ff" },
  Chemistry: { color: "#0d9488", soft: "#ecfdf5" },
  Mathematics: { color: "#d97706", soft: "#fffbeb" },
};

export interface PaperSection<T> {
  subject: Subject;
  /** A, B, C … */
  letter: string;
  items: T[];
  /** Number the section's first question carries in the whole paper (1-based). */
  firstNumber: number;
}

/** "A" for 0, "B" for 1 … */
export function sectionLetter(index: number): string {
  return String.fromCharCode(65 + Math.max(0, index));
}

/**
 * Group a paper into sections in exam order. Subjects with no questions are
 * skipped, so a Physics-only paper is Section A alone rather than a gap — and an
 * unexpected subject still appears, at the end, instead of vanishing.
 */
export function paperSections<T extends { subject: Subject }>(items: T[]): PaperSection<T>[] {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const list = buckets.get(item.subject) ?? [];
    list.push(item);
    buckets.set(item.subject, list);
  }

  const known = SUBJECT_ORDER.filter((subject) => buckets.has(subject));
  const extra = [...buckets.keys()].filter((subject) => !SUBJECT_ORDER.includes(subject as Subject));

  const sections: PaperSection<T>[] = [];
  let number = 1;
  for (const subject of [...known, ...extra] as Subject[]) {
    const list = buckets.get(subject);
    if (!list || !list.length) continue;
    sections.push({ subject, letter: sectionLetter(sections.length), items: list, firstNumber: number });
    number += list.length;
  }
  return sections;
}

/** The question numbers inside one section, continuous across the paper. */
export function sectionNumbers<T>(section: PaperSection<T>): number[] {
  return section.items.map((_, i) => section.firstNumber + i);
}

/** "Q1–Q25", or "Q12" when a section holds a single question. */
export function sectionRangeLabel<T>(section: PaperSection<T>): string {
  const numbers = sectionNumbers(section);
  if (!numbers.length) return "";
  const first = numbers[0];
  const last = numbers[numbers.length - 1];
  return first === last ? `Q${first}` : `Q${first}–Q${last}`;
}
