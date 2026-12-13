/**
 * The bulk-import payload, however it arrives: pasted text, a dropped `.json`
 * file, a single question object, or the `{ "questions": [ … ] }` envelope the
 * publish API itself uses.
 *
 * Kept out of the admin component so it can be tested: a payload of the wrong
 * shape used to read as "one question" and fail with a confusing per-field
 * error instead of naming the shape problem.
 */

/** The server refuses more than this many rows in one request (HTTP 413). */
export const MAX_IMPORT_QUESTIONS = 500;

/**
 * How much JSON the browser will parse in one go. The upload itself is sent in
 * batches (`publishQuestions`), so this is about not freezing the tab on a
 * runaway file rather than about any request limit.
 */
export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

/**
 * Whatever was parsed → the rows to publish.
 *
 * Entries that are not objects become `{}` rather than being dropped, so the
 * `#index` in a rejection still points at the right line of the file.
 */
export function importList(parsed: unknown): Record<string, unknown>[] {
  const envelope =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as { questions?: unknown }).questions
      : undefined;
  const raw: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(envelope) ? envelope : [parsed];
  return raw.map((item) =>
    item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : {},
  );
}

/** "1.4 MB" / "812 KB" — for the little label next to a loaded file. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
