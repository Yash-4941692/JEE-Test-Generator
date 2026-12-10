"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "./auth-context";
import { fetchChapterCounts } from "./data";
import { ALL_CHAPTERS, SUBJECT_ORDER } from "./syllabus";
import type { ChapterCount, MarkingPattern, Subject } from "./types";
import { chapterKey } from "./types";

export interface SubjectAvailability {
  subject: Subject;
  totalUnits: number;
  availableUnits: number;
  totalQuestions: number;
  selectedUnits: number;
  selectedQuestions: number;
  mcq: number;
  numerical: number;
  selectedMcq: number;
  selectedNumerical: number;
}

/**
 * Loads live chapter counts from Supabase + the user's selection (cloud or
 * local), and exposes helpers for strict chapter gating.
 */
export function useChapterData() {
  const { store, user, updateProfile, profile, loading: authLoading } = useAuth();
  const [counts, setCounts] = useState<ChapterCount[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [marking, setMarking] = useState<MarkingPattern>("2025_2026");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [liveCounts, savedSelected, savedMarking] = await Promise.all([
        fetchChapterCounts(),
        store.getSelectedChapters(),
        store.getMarkingPattern(),
      ]);
      setCounts(liveCounts);
      setSelected(savedSelected);
      setMarking(savedMarking);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load chapter data");
    } finally {
      setLoading(false);
    }
  }, [store]);

  useEffect(() => {
    if (authLoading) return;
    void load();
  }, [authLoading, load, user?.id]);

  const countByKey = useMemo(() => {
    const map = new Map<string, ChapterCount>();
    for (const c of counts) map.set(chapterKey(c.subject, c.chapter), c);
    return map;
  }, [counts]);

  const isAvailable = useCallback(
    (subject: string, chapter: string) => (countByKey.get(chapterKey(subject, chapter))?.total ?? 0) > 0,
    [countByKey],
  );

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  /** Selection restricted to chapters that still have questions. */
  const effectiveSelected = useMemo(
    () => selected.filter((key) => (countByKey.get(key)?.total ?? 0) > 0),
    [selected, countByKey],
  );

  const staleCount = selected.length - effectiveSelected.length;

  const availability = useMemo<SubjectAvailability[]>(() => {
    return SUBJECT_ORDER.map((subject) => {
      const chapters = ALL_CHAPTERS.filter((c) => c.subject === subject);
      let availableUnits = 0;
      let totalQuestions = 0;
      let selectedUnits = 0;
      let selectedQuestions = 0;
      let mcq = 0;
      let numerical = 0;
      let selectedMcq = 0;
      let selectedNumerical = 0;
      for (const c of chapters) {
        const key = chapterKey(subject, c.chapter);
        const stat = countByKey.get(key);
        if (stat && stat.total > 0) {
          availableUnits += 1;
          totalQuestions += stat.total;
          mcq += stat.mcq;
          numerical += stat.numerical;
          if (selectedSet.has(key)) {
            selectedUnits += 1;
            selectedQuestions += stat.total;
            selectedMcq += stat.mcq;
            selectedNumerical += stat.numerical;
          }
        }
      }
      return {
        subject,
        totalUnits: chapters.length,
        availableUnits,
        totalQuestions,
        selectedUnits,
        selectedQuestions,
        mcq,
        numerical,
        selectedMcq,
        selectedNumerical,
      };
    });
  }, [countByKey, selectedSet]);

  const persist = useCallback(
    async (next: string[]) => {
      setSaving(true);
      try {
        if (user) await updateProfile({ selected_chapters: next });
        else await store.saveSelectedChapters(next);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not save selection");
      } finally {
        setSaving(false);
      }
    },
    [store, updateProfile, user],
  );

  const setSelection = useCallback(
    (next: string[], options: { persist?: boolean; debounce?: boolean } = {}) => {
      setSelected(next);
      if (options.persist === false) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (options.debounce === false) {
        void persist(next);
        return;
      }
      saveTimer.current = setTimeout(() => void persist(next), 500);
    },
    [persist],
  );

  const toggleChapter = useCallback(
    (subject: string, chapter: string) => {
      const key = chapterKey(subject, chapter);
      const stat = countByKey.get(key);
      if (!stat || stat.total === 0) return; // strict gating
      const next = selectedSet.has(key) ? selected.filter((k) => k !== key) : [...selected, key];
      setSelection(next);
    },
    [countByKey, selected, selectedSet, setSelection],
  );

  const selectAllAvailable = useCallback(
    (subject?: Subject) => {
      const keys = ALL_CHAPTERS.filter((c) => (!subject || c.subject === subject))
        .filter((c) => (countByKey.get(chapterKey(c.subject, c.chapter))?.total ?? 0) > 0)
        .map((c) => chapterKey(c.subject, c.chapter));
      setSelection([...new Set([...selected, ...keys])]);
    },
    [countByKey, selected, setSelection],
  );

  const deselectAll = useCallback(
    (subject?: Subject) => {
      if (!subject) {
        setSelection([], { debounce: false });
        return;
      }
      setSelection(
        selected.filter((key) => !key.startsWith(`${subject}::`)),
        { debounce: false },
      );
    },
    [selected, setSelection],
  );

  const toggleSubject = useCallback(
    (subject: Subject, on: boolean) => {
      if (on) selectAllAvailable(subject);
      else deselectAll(subject);
    },
    [selectAllAvailable, deselectAll],
  );

  const setMarkingPattern = useCallback(
    async (pattern: MarkingPattern) => {
      setMarking(pattern);
      try {
        await store.saveMarkingPattern(pattern);
        if (user) await updateProfile({ marking_pattern: pattern });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not save marking pattern");
      }
    },
    [store, updateProfile, user],
  );

  return {
    counts,
    countByKey,
    selected,
    selectedSet,
    effectiveSelected,
    staleCount,
    availability,
    marking,
    setMarkingPattern,
    loading: loading || authLoading,
    error,
    saving,
    reload: load,
    toggleChapter,
    selectAllAvailable,
    deselectAll,
    toggleSubject,
    setSelection,
    isAvailable,
    isAdmin: Boolean(profile?.is_admin),
    totalSelectedQuestions: availability.reduce((acc, a) => acc + a.selectedQuestions, 0),
    totalAvailableQuestions: availability.reduce((acc, a) => acc + a.totalQuestions, 0),
  };
}
