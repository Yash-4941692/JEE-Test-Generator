"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseBrowser } from "./supabase/client";
import { guestStore } from "./local-store";
import type { GeneratedPaper, MarkingPattern, MockAttempt, MockState } from "./types";

/**
 * Unified persistence for guest (localStorage) and signed-in (Supabase) users.
 * Screens never care which backend is active.
 */
export interface Store {
  kind: "guest" | "cloud";
  getSelectedChapters(): Promise<string[]>;
  saveSelectedChapters(chapters: string[]): Promise<void>;
  getMarkingPattern(): Promise<MarkingPattern>;
  saveMarkingPattern(pattern: MarkingPattern): Promise<void>;
  getActiveMock(): Promise<MockState | null>;
  saveActiveMock(state: MockState): Promise<void>;
  clearActiveMock(): Promise<void>;
  listAttempts(): Promise<MockAttempt[]>;
  getAttempt(id: string): Promise<MockAttempt | null>;
  saveAttempt(attempt: MockAttempt): Promise<MockAttempt>;
  /** Deletes one attempt — and only the signed-in student's own. */
  deleteAttempt(id: string): Promise<void>;
  listPapers(): Promise<GeneratedPaper[]>;
  getPaper(id: string): Promise<GeneratedPaper | null>;
  savePaper(paper: GeneratedPaper): Promise<GeneratedPaper>;
  deletePaper(id: string): Promise<void>;
}

function sb(): SupabaseClient {
  return supabaseBrowser();
}

async function upsertProfile(patch: Record<string, unknown>): Promise<void> {
  const client = sb();
  const { data: auth } = await client.auth.getUser();
  const user = auth.user;
  if (!user) throw new Error("Not signed in");

  const { data, error } = await client
    .from("user_profiles")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", user.id)
    .select("id");

  if (error) throw new Error(error.message);
  if (!data || data.length === 0) {
    const { error: insertError } = await client
      .from("user_profiles")
      .insert({ id: user.id, email: user.email ?? null, ...patch });
    if (insertError) throw new Error(insertError.message);
  }
}

function mapAttemptRow(row: Record<string, unknown>): MockAttempt {
  return {
    id: String(row.id),
    user_id: (row.user_id as string) ?? null,
    title: String(row.title ?? "Mock Test"),
    is_partial: Boolean(row.is_partial),
    total_marks: Number(row.total_marks ?? 0),
    max_marks: Number(row.max_marks ?? 300),
    correct: Number(row.correct ?? 0),
    incorrect: Number(row.incorrect ?? 0),
    unattempted: Number(row.unattempted ?? 0),
    accuracy: Number(row.accuracy ?? 0),
    time_spent_sec: Number(row.time_spent_sec ?? 0),
    subject_scores: (row.subject_scores as MockAttempt["subject_scores"]) ?? {},
    question_results: (row.question_results as MockAttempt["question_results"]) ?? [],
    question_sig: (row.question_sig as string) ?? null,
    created_at: String(row.created_at ?? new Date().toISOString()),
  };
}

function mapPaperRow(row: Record<string, unknown>): GeneratedPaper {
  return {
    id: String(row.id),
    user_id: (row.user_id as string) ?? null,
    title: String(row.title ?? "Generated Paper"),
    mode: String(row.mode ?? "practice"),
    subject_scope: String(row.subject_scope ?? "Combined PCM"),
    question_ids: Array.isArray(row.question_ids) ? (row.question_ids as string[]) : [],
    question_sig: (row.question_sig as string) ?? null,
    created_at: String(row.created_at ?? new Date().toISOString()),
  };
}

const cloudStore: Store = {
  kind: "cloud",

  async getSelectedChapters() {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) return [];
    const { data, error } = await client
      .from("user_profiles")
      .select("selected_chapters")
      .eq("id", auth.user.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const value = data?.selected_chapters;
    return Array.isArray(value) ? (value as string[]) : [];
  },

  async saveSelectedChapters(chapters) {
    await upsertProfile({ selected_chapters: chapters });
  },

  async getMarkingPattern() {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) return "2025_2026";
    const { data } = await client
      .from("user_profiles")
      .select("marking_pattern")
      .eq("id", auth.user.id)
      .maybeSingle();
    const p = data?.marking_pattern as MarkingPattern | undefined;
    return p === "pre_2025" ? "pre_2025" : "2025_2026";
  },

  async saveMarkingPattern(pattern) {
    await upsertProfile({ marking_pattern: pattern });
  },

  async getActiveMock() {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) return null;
    const { data, error } = await client
      .from("active_mocks")
      .select("mock_state")
      .eq("user_id", auth.user.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const state = data?.mock_state as MockState | undefined;
    return state && Array.isArray(state.questions) ? state : null;
  },

  async saveActiveMock(state) {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) throw new Error("Not signed in");
    const { error } = await client.from("active_mocks").upsert(
      {
        user_id: auth.user.id,
        mock_state: state,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (error) throw new Error(error.message);
  },

  async clearActiveMock() {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) return;
    await client.from("active_mocks").delete().eq("user_id", auth.user.id);
  },

  async listAttempts() {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) return [];
    const { data, error } = await client
      .from("mock_attempts")
      .select("*")
      .eq("user_id", auth.user.id)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => mapAttemptRow(row as Record<string, unknown>));
  },

  async getAttempt(id) {
    const client = sb();
    const { data, error } = await client.from("mock_attempts").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapAttemptRow(data as Record<string, unknown>) : null;
  },

  async saveAttempt(attempt) {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) throw new Error("Not signed in");
    const payload = {
      id: attempt.id,
      user_id: auth.user.id,
      title: attempt.title,
      is_partial: attempt.is_partial,
      total_marks: attempt.total_marks,
      max_marks: attempt.max_marks,
      correct: attempt.correct,
      incorrect: attempt.incorrect,
      unattempted: attempt.unattempted,
      accuracy: attempt.accuracy,
      time_spent_sec: attempt.time_spent_sec,
      subject_scores: attempt.subject_scores,
      question_results: attempt.question_results,
      question_sig: attempt.question_sig ?? null,
    };
    const { data, error } = await client.from("mock_attempts").insert(payload).select("*").single();
    if (error) throw new Error(error.message);
    return mapAttemptRow(data as Record<string, unknown>);
  },

  async listPapers() {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) return [];
    const { data, error } = await client
      .from("generated_papers")
      .select("*")
      .eq("user_id", auth.user.id)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => mapPaperRow(row as Record<string, unknown>));
  },

  async getPaper(id) {
    const client = sb();
    const { data, error } = await client.from("generated_papers").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapPaperRow(data as Record<string, unknown>) : null;
  },

  async savePaper(paper) {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) throw new Error("Not signed in");
    const { data, error } = await client
      .from("generated_papers")
      .insert({
        user_id: auth.user.id,
        title: paper.title,
        mode: paper.mode,
        subject_scope: paper.subject_scope,
        question_ids: paper.question_ids,
        question_sig: paper.question_sig ?? null,
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return mapPaperRow(data as Record<string, unknown>);
  },

  async deletePaper(id) {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    const user = auth.user;
    if (!user) throw new Error("Not signed in");
    // Ask for the deleted row back. A delete that RLS filters out returns no
    // error and no rows, which looks exactly like success — so an empty result
    // is reported instead of leaving a paper on screen that no longer exists.
    const { data, error } = await client
      .from("generated_papers")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) {
      throw new Error("This paper is not in your account any more — reload to refresh the list.");
    }
  },

  async deleteAttempt(id) {
    const client = sb();
    const { data: auth } = await client.auth.getUser();
    const user = auth.user;
    if (!user) throw new Error("Not signed in");
    // RLS already limits this to the student's own rows; the filter makes the
    // intent explicit and keeps a stale id from touching anything else.
    const { error } = await client.from("mock_attempts").delete().eq("id", id).eq("user_id", user.id);
    if (error) throw new Error(error.message);
  },
};

const localStore: Store = {
  kind: "guest",
  async getSelectedChapters() {
    return guestStore.getChapters();
  },
  async saveSelectedChapters(chapters) {
    guestStore.setChapters(chapters);
  },
  async getMarkingPattern() {
    return guestStore.getMarkingPattern();
  },
  async saveMarkingPattern(pattern) {
    guestStore.setMarkingPattern(pattern);
  },
  async getActiveMock() {
    return guestStore.getActiveMock();
  },
  async saveActiveMock(state) {
    guestStore.setActiveMock(state);
  },
  async clearActiveMock() {
    guestStore.clearActiveMock();
  },
  async listAttempts() {
    return guestStore.getAttempts();
  },
  async getAttempt(id) {
    return guestStore.getAttempts().find((a) => a.id === id) ?? null;
  },
  async saveAttempt(attempt) {
    guestStore.addAttempt(attempt);
    return attempt;
  },
  async listPapers() {
    return guestStore.getPapers();
  },
  async getPaper(id) {
    return guestStore.getPapers().find((p) => p.id === id) ?? null;
  },
  async savePaper(paper) {
    guestStore.addPaper(paper);
    return paper;
  },
  async deletePaper(id) {
    guestStore.deletePaper(id);
  },
  async deleteAttempt(id) {
    guestStore.deleteAttempt(id);
  },
};

export function createStore(userId: string | null | undefined): Store {
  return userId ? cloudStore : localStore;
}

/** Copies local guest progress into the signed-in account. */
export async function mergeGuestDataIntoCloud(): Promise<{
  chapters: number;
  attempts: number;
  papers: number;
  activeMock: boolean;
}> {
  const client = sb();
  const { data: auth } = await client.auth.getUser();
  const user = auth.user;
  if (!user) throw new Error("Not signed in");

  const result = { chapters: 0, attempts: 0, papers: 0, activeMock: false };

  const { data: profile } = await client
    .from("user_profiles")
    .select("selected_chapters")
    .eq("id", user.id)
    .maybeSingle();
  const cloudChapters = Array.isArray(profile?.selected_chapters) ? (profile!.selected_chapters as string[]) : [];
  const localChapters = guestStore.getChapters();
  if (localChapters.length && cloudChapters.length === 0) {
    await upsertProfile({ selected_chapters: localChapters });
    result.chapters = localChapters.length;
  }

  const localPapers = guestStore.getPapers();
  if (localPapers.length) {
    const rows = localPapers.map((p) => ({
      user_id: user.id,
      title: p.title,
      mode: p.mode,
      subject_scope: p.subject_scope,
      question_ids: p.question_ids,
      question_sig: p.question_sig ?? null,
      created_at: p.created_at,
    }));
    const { error } = await client.from("generated_papers").insert(rows);
    if (!error) result.papers = rows.length;
  }

  const localAttempts = guestStore.getAttempts();
  if (localAttempts.length) {
    const rows = localAttempts.map((a) => ({
      user_id: user.id,
      title: a.title,
      is_partial: a.is_partial,
      total_marks: a.total_marks,
      max_marks: a.max_marks,
      correct: a.correct,
      incorrect: a.incorrect,
      unattempted: a.unattempted,
      accuracy: a.accuracy,
      time_spent_sec: a.time_spent_sec,
      subject_scores: a.subject_scores,
      question_results: a.question_results,
      question_sig: a.question_sig ?? null,
      created_at: a.created_at,
    }));
    const { error } = await client.from("mock_attempts").insert(rows);
    if (!error) result.attempts = rows.length;
  }

  const localMock = guestStore.getActiveMock();
  if (localMock) {
    const { data: existing } = await client
      .from("active_mocks")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!existing) {
      const { error } = await client
        .from("active_mocks")
        .insert({ user_id: user.id, mock_state: localMock });
      if (!error) result.activeMock = true;
    }
  }

  guestStore.clearAll();
  try {
    window.localStorage.setItem("jeepg.merged_into_cloud", new Date().toISOString());
  } catch {
    /* ignore */
  }

  return result;
}
