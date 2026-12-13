import { createAdminClient } from "./supabase/admin";

/** How far back "recent" reaches when deciding what not to repeat. */
const RECENT_PAPERS = 30;

/**
 * The questions this reader has already been given.
 *
 * A student generating a second paper on the same chapters expects fresh
 * questions, not the same 150 reshuffled. The ids of their last few papers are
 * the whole memory we need. Guests keep their papers in the browser, so there
 * is nothing to read for them — they simply get a plain random draw.
 *
 * Read with the service key: `generated_papers` is RLS-scoped to its owner, and
 * this is a server-side read of the caller's own rows, filtered by the user id
 * from their session — never by anything the request body says.
 */
export async function recentlyUsedQuestionIds(userId: string | null): Promise<string[]> {
  try {
    if (!userId) return [];

    const { data, error } = await createAdminClient()
      .from("generated_papers")
      .select("question_ids")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(RECENT_PAPERS);
    if (error || !data) return [];

    const ids = new Set<string>();
    for (const row of data) {
      const list = (row as { question_ids?: unknown }).question_ids;
      if (!Array.isArray(list)) continue;
      for (const id of list) if (typeof id === "string") ids.add(id);
    }
    return [...ids];
  } catch {
    return [];
  }
}
