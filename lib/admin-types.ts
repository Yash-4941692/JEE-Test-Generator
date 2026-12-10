import type { Question } from "./types";

/** Draft question returned by /api/admin/extract-pdf (before publishing). */
export interface ExtractedQuestion extends Omit<Question, "created_at"> {
  requires_diagram: boolean;
  diagram_description: string;
  page_number: number;
  /** Reasons this draft needs a human look before publishing (server-computed). */
  review_flags: string[];
}

/** Result of one AI solution + answer-key verification pass. */
export interface SolutionResult {
  id: string;
  solution_latex: string;
  final_answer: string;
  status: import("./types").SolutionStatus;
  note: string;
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
