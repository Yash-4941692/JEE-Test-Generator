"use client";

import type { GeneratedPaper, MarkingPattern, MockAttempt, MockState } from "./types";

const KEYS = {
  chapters: "jeepg.selected_chapters",
  marking: "jeepg.marking_pattern",
  activeMock: "jeepg.active_mock",
  attempts: "jeepg.attempts",
  papers: "jeepg.papers",
  merged: "jeepg.merged_into_cloud",
  theme: "jeepg.theme",
} as const;

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota exceeded / privacy mode */
  }
}

function remove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export const guestStore = {
  keys: KEYS,
  getChapters(): string[] {
    const v = read<string[]>(KEYS.chapters, []);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  },
  setChapters(chapters: string[]) {
    write(KEYS.chapters, chapters);
  },
  getMarkingPattern(): MarkingPattern {
    return read<MarkingPattern>(KEYS.marking, "2025_2026");
  },
  setMarkingPattern(pattern: MarkingPattern) {
    write(KEYS.marking, pattern);
  },
  getActiveMock(): MockState | null {
    const v = read<MockState | null>(KEYS.activeMock, null);
    return v && typeof v === "object" && Array.isArray(v.questions) ? v : null;
  },
  setActiveMock(state: MockState) {
    write(KEYS.activeMock, state);
  },
  clearActiveMock() {
    remove(KEYS.activeMock);
  },
  getAttempts(): MockAttempt[] {
    const v = read<MockAttempt[]>(KEYS.attempts, []);
    return Array.isArray(v) ? v : [];
  },
  addAttempt(attempt: MockAttempt) {
    const list = guestStore.getAttempts();
    write(KEYS.attempts, [attempt, ...list.filter((a) => a.id !== attempt.id)].slice(0, 200));
  },
  deleteAttempt(id: string) {
    write(
      KEYS.attempts,
      guestStore.getAttempts().filter((a) => a.id !== id),
    );
  },
  getPapers(): GeneratedPaper[] {
    const v = read<GeneratedPaper[]>(KEYS.papers, []);
    return Array.isArray(v) ? v : [];
  },
  addPaper(paper: GeneratedPaper) {
    const list = guestStore.getPapers();
    write(KEYS.papers, [paper, ...list.filter((p) => p.id !== paper.id)].slice(0, 100));
  },
  deletePaper(id: string) {
    write(
      KEYS.papers,
      guestStore.getPapers().filter((p) => p.id !== id),
    );
  },
  clearAll() {
    Object.values(KEYS).forEach((k) => {
      if (k !== KEYS.theme && k !== KEYS.merged) remove(k);
    });
  },
  hasGuestData(): boolean {
    return (
      guestStore.getChapters().length > 0 ||
      guestStore.getAttempts().length > 0 ||
      guestStore.getPapers().length > 0 ||
      Boolean(guestStore.getActiveMock())
    );
  },
};
