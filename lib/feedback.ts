"use client";

/**
 * Feedback and issue reports.
 *
 * Students write; the admin triages. The four kinds exist because the answer is
 * different for each: a bug gets fixed, a content issue gets checked against the
 * source PDF, an improvement gets weighed, and "other" gets read.
 *
 * A report can be sent without an account — the person who notices a broken
 * question is often mid-paper and not signed in. Signed-in writers can see the
 * status of what they sent; guest reports are write-only, and the page says so.
 */
import { supabaseBrowser } from "./supabase/client";

export type FeedbackKind = "improvement" | "bug" | "content" | "other";
export type FeedbackStatus = "new" | "in_progress" | "done" | "unresolved" | "not_required";

export const FEEDBACK_KINDS: { id: FeedbackKind; label: string; hint: string }[] = [
  {
    id: "improvement",
    label: "Improvement idea",
    hint: "Something the app should do better — a feature, a flow, a wording.",
  },
  {
    id: "bug",
    label: "Bug",
    hint: "Something is broken: a button, a page, a score, an export.",
  },
  {
    id: "content",
    label: "Question / answer issue",
    hint: "A statement, option, diagram or answer key that does not match the source paper.",
  },
  {
    id: "other",
    label: "Anything else",
    hint: "Whatever does not fit above.",
  },
];

export const FEEDBACK_STATUSES: FeedbackStatus[] = [
  "new",
  "in_progress",
  "done",
  "unresolved",
  "not_required",
];

export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = {
  new: "New",
  in_progress: "On it",
  done: "Done",
  unresolved: "Unresolved",
  not_required: "Not required",
};

export const FEEDBACK_STATUS_HINT: Record<FeedbackStatus, string> = {
  new: "Not looked at yet",
  in_progress: "Being worked on",
  done: "Shipped or answered",
  unresolved: "Real, but not fixed yet",
  not_required: "Read and deliberately not doing it",
};

export function statusTone(status: FeedbackStatus): { bg: string; fg: string } {
  switch (status) {
    case "done":
      return { bg: "var(--success-soft)", fg: "var(--success)" };
    case "in_progress":
      return { bg: "var(--warn-soft)", fg: "var(--warn)" };
    case "unresolved":
      return { bg: "var(--danger-soft)", fg: "var(--danger)" };
    case "not_required":
      return { bg: "var(--surface-2)", fg: "var(--muted)" };
    default:
      return { bg: "var(--primary-soft)", fg: "var(--primary)" };
  }
}

/** Still on the admin's plate. */
export function isOpenStatus(status: FeedbackStatus): boolean {
  return status === "new" || status === "in_progress" || status === "unresolved";
}

export interface FeedbackEntry {
  id: string;
  user_id: string | null;
  email: string | null;
  name: string | null;
  kind: FeedbackKind;
  message: string;
  page: string | null;
  status: FeedbackStatus;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
}

export const MAX_FEEDBACK_LENGTH = 4000;

function mapRow(row: Record<string, unknown>): FeedbackEntry {
  return {
    id: String(row.id),
    user_id: (row.user_id as string | null) ?? null,
    email: (row.email as string | null) ?? null,
    name: (row.name as string | null) ?? null,
    kind: (row.kind as FeedbackKind) ?? "other",
    message: String(row.message ?? ""),
    page: (row.page as string | null) ?? null,
    status: (row.status as FeedbackStatus) ?? "new",
    admin_note: (row.admin_note as string | null) ?? null,
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
}

export function kindLabel(kind: FeedbackKind): string {
  return FEEDBACK_KINDS.find((k) => k.id === kind)?.label ?? "Feedback";
}

/** Newest first, and within a status the admin sees the oldest unread first. */
export function sortFeedback(entries: FeedbackEntry[]): FeedbackEntry[] {
  return [...entries].sort((a, b) => {
    const aTime = new Date(a.created_at).getTime() || 0;
    const bTime = new Date(b.created_at).getTime() || 0;
    return bTime - aTime;
  });
}

export function feedbackCounts(entries: FeedbackEntry[]): Record<"all" | FeedbackStatus, number> {
  const counts = { all: entries.length } as Record<"all" | FeedbackStatus, number>;
  for (const status of FEEDBACK_STATUSES) counts[status] = 0;
  for (const entry of entries) counts[entry.status] += 1;
  return counts;
}

export async function submitFeedback(input: {
  kind: FeedbackKind;
  message: string;
  page?: string | null;
}): Promise<void> {
  const client = supabaseBrowser();
  const { data: auth } = await client.auth.getUser();
  const user = auth.user;
  const message = input.message.trim();
  if (message.length < 3) throw new Error("Write at least a sentence so the report is actionable.");
  if (message.length > MAX_FEEDBACK_LENGTH) {
    throw new Error(`Keep it under ${MAX_FEEDBACK_LENGTH} characters.`);
  }

  const { error } = await client.from("feedback").insert({
    user_id: user?.id ?? null,
    email: user?.email ?? null,
    name: (user?.user_metadata?.full_name as string | undefined) ?? null,
    kind: input.kind,
    message,
    page: input.page?.slice(0, 200) ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function listMyFeedback(limit = 20): Promise<FeedbackEntry[]> {
  const client = supabaseBrowser();
  const { data: auth } = await client.auth.getUser();
  const user = auth.user;
  if (!user) return [];
  const { data, error } = await client
    .from("feedback")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return sortFeedback((data ?? []).map((row) => mapRow(row as Record<string, unknown>)));
}

export async function listAllFeedback(limit = 300): Promise<FeedbackEntry[]> {
  const client = supabaseBrowser();
  const { data, error } = await client
    .from("feedback")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return sortFeedback((data ?? []).map((row) => mapRow(row as Record<string, unknown>)));
}

export async function setFeedbackStatus(id: string, status: FeedbackStatus): Promise<void> {
  const client = supabaseBrowser();
  const { error } = await client
    .from("feedback")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}
