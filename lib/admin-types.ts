import type { Question } from "./types";

/** Draft question returned by /api/admin/extract-pdf (before publishing). */
export interface ExtractedQuestion extends Omit<Question, "created_at"> {
  requires_diagram: boolean;
  diagram_description: string;
  page_number: number;
  /** Printed Q-number from the PDF — review only, never published. */
  question_number: number;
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

/** Server-side facts about one extraction run — shown when Gemini finds nothing. */
export interface ExtractionDiagnostics {
  model: string;
  passes: Array<{
    pass?: string;
    model?: string;
    finishReason?: string | null;
    returned?: number;
    promptTokens?: number | null;
    outputTokens?: number | null;
    thoughtTokens?: number | null;
    error?: string;
  }>;
  kept: number;
  returnedByModel: number;
  rejected: { noStatement: number; unknownSubject: number; badOptions: number; duplicate: number };
  pdfBytes: number;
  approxPages: number | null;
  hasTextLayer: boolean;
  encrypted: boolean;
  pageRange: string | null;
  slicesAttempted?: number;
  answerKeyEntries?: number;
  answersFromKey?: number;
  finishReason: string | null;
  emptyReason: string | null;
}
