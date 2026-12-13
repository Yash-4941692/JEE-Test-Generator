/**
 * How a bulk import is cut into requests.
 *
 * Vercel refuses a request body over ~4.5 MB before it reaches the function. A
 * 300-question chapter file is 5 MB of LaTeX and options, so sending it whole
 * produced nothing but `Publish failed (413)` — the import never ran.
 *
 * The file is therefore cut into batches that are small on both axes: a byte
 * ceiling well under the platform limit, and a row ceiling that keeps each
 * batch's server work (validation, id lookups, upsert) short. Pure arithmetic,
 * so it can be tested without a browser or a database.
 */

/** ≈1.2 MB of JSON per request — a third of the platform limit. */
export const MAX_BATCH_BYTES = 1_200_000;

/** Rows per request. Keeps each validation pass and upsert quick. */
export const MAX_BATCH_ROWS = 40;

export interface Batch {
  rows: Array<Record<string, unknown>>;
  /** Index of this batch's first row in the original array. */
  offset: number;
}

export function planBatches(questions: Array<Record<string, unknown>>): Batch[] {
  const batches: Batch[] = [];
  let start = 0;
  let bytes = 0;

  for (let i = 0; i < questions.length; i++) {
    let size = 0;
    try {
      size = JSON.stringify(questions[i]).length + 1;
    } catch {
      size = 0; // circular values fail validation server-side, not here
    }
    const count = i - start;
    if (count > 0 && (bytes + size > MAX_BATCH_BYTES || count >= MAX_BATCH_ROWS)) {
      batches.push({ rows: questions.slice(start, i), offset: start });
      start = i;
      bytes = 0;
    }
    bytes += size;
  }

  if (start < questions.length) batches.push({ rows: questions.slice(start), offset: start });
  return batches;
}
