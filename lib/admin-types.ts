import type { Question } from "./types";

/** Draft question returned by /api/admin/extract-pdf (before publishing). */
export interface ExtractedQuestion extends Omit<Question, "created_at"> {
  requires_diagram: boolean;
  diagram_description: string;
  page_number: number;
}

export interface PublishError {
  index: number;
  id?: string;
  message: string;
}

export interface PublishResult {
  ok: boolean;
  inserted: number;
  updated: number;
  total: number;
}
