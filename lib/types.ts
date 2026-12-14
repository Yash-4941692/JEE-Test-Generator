// Shared domain types.

export type Subject = "Physics" | "Chemistry" | "Mathematics";
export const SUBJECTS: Subject[] = ["Physics", "Chemistry", "Mathematics"];

export type QuestionType = "MCQ" | "NUMERICAL";
export type Difficulty = "Easy" | "Moderate" | "Hard";
export type Session = "Session 1" | "Session 2";
export type DiagramStatus = "none" | "attached" | "missing_original";
/**
 * Where the written solution came from.
 * `ai_confirmed` = AI-written, consistent with the printed answer key, and
 * confirmed by a student reading it. Only this status is ever stored by the app.
 */
export type SolutionStatus = "none" | "official" | "ai_verified" | "ai_unverified" | "ai_mismatch" | "ai_confirmed";
export const SOLUTION_STATUS_LABEL: Record<SolutionStatus, string> = {
  none: "No solution",
  official: "Official solution",
  ai_verified: "AI solution · matches key",
  ai_unverified: "AI solution · unverified",
  ai_mismatch: "AI solution · disagrees with key",
  ai_confirmed: "AI solution · confirmed by a student",
};
export type MarkingPattern = "2025_2026" | "pre_2025";
export type PaperMode = "revision" | "practice" | "challenge" | "weak";

export type OptionsMap = Partial<Record<"A" | "B" | "C" | "D", string>>;

export interface Question {
  id: string;
  year: number;
  session: Session;
  exam_date: string;
  shift: string;
  subject: Subject;
  chapter: string;
  concept: string;
  concept_cluster: string;
  type: QuestionType;
  difficulty: Difficulty;
  statement_latex: string;
  options_json: OptionsMap;
  correct_answer: string;
  solution_latex: string;
  solution_status?: SolutionStatus;
  diagram_urls: string[];
  diagram_status: DiagramStatus;
  source_ref: string;
  created_at?: string;
}

export interface UserProfile {
  id: string;
  email: string | null;
  display_name: string | null;
  is_admin: boolean;
  selected_chapters: string[];
  marking_pattern: MarkingPattern;
  updated_at: string | null;
}

export interface ChapterCount {
  subject: Subject;
  chapter: string;
  total: number;
  mcq: number;
  numerical: number;
  first_year: number | null;
  last_year: number | null;
  years_covered: number;
}

export interface ConceptCluster {
  subject: Subject;
  chapter: string;
  concept_cluster: string;
  occurrences: number;
  years_seen: number;
  first_year: number | null;
  last_year: number | null;
  years: number[];
}

export type QuestionStatus = "correct" | "incorrect" | "unattempted";

export interface QuestionResult {
  question_id: string;
  subject: Subject;
  chapter: string;
  concept_cluster: string;
  type: QuestionType;
  difficulty: Difficulty;
  selected_answer: string | null;
  correct_answer: string;
  status: QuestionStatus;
  marks_awarded: number;
  year: number;
  session: Session;
  /** Withdrawn by the paper: the marks went to everyone, so no answer is wrong. */
  bonus?: boolean;
}

export interface SubjectScore {
  score: number;
  max: number;
  correct: number;
  incorrect: number;
  unattempted: number;
}

export interface MockAttempt {
  id: string;
  user_id?: string | null;
  title: string;
  is_partial: boolean;
  total_marks: number;
  max_marks: number;
  correct: number;
  incorrect: number;
  unattempted: number;
  accuracy: number;
  time_spent_sec: number;
  subject_scores: Partial<Record<Subject, SubjectScore>>;
  question_results: QuestionResult[];
  /** Signature the server issued with this attempt's questions. */
  question_sig?: string | null;
  created_at: string;
}

export interface GeneratedPaper {
  id: string;
  user_id?: string | null;
  title: string;
  mode: string;
  subject_scope: string;
  question_ids: string[];
  /** Signature the server issued with these ids; required to load them again. */
  question_sig?: string | null;
  created_at: string;
}

export interface MockState {
  /** Client-generated id, also stored as the active_mocks row key. */
  id: string;
  title: string;
  started_at: string;
  duration_sec: number;
  marking_pattern: MarkingPattern;
  is_partial: boolean;
  questions: Question[];
  /** Signature the server issued with these questions. */
  question_sig?: string | null;
  answers: Record<string, string | null>;
  marked: Record<string, boolean>;
  visited: Record<string, boolean>;
  current_index: number;
  updated_at: string;
}

export interface MockSetupSubjectAvailability {
  subject: Subject;
  chapterCount: number;
  mcqAvailable: number;
  mcqRequired: number;
  numericalAvailable: number;
  numericalRequired: number;
  enough: boolean;
}

export interface QuestionFilter {
  subjects?: Subject[];
  chapters?: string[]; // `${subject}::${chapter}` or chapter names
  types?: QuestionType[];
  difficulties?: Difficulty[];
  years?: number[];
  limit?: number;
}

export const MARKING = {
  "2025_2026": {
    label: "2025–2026 Pattern",
    description: "+4 for every correct answer (MCQ & Numerical), −1 for every wrong answer.",
    mcqCorrect: 4,
    mcqWrong: -1,
    numericalCorrect: 4,
    numericalWrong: -1,
    total: 300,
  },
  pre_2025: {
    label: "Pre-2025 Pattern",
    description: "+4 / −1 for MCQ; +4 / 0 for Numerical (no negative marking).",
    mcqCorrect: 4,
    mcqWrong: -1,
    numericalCorrect: 4,
    numericalWrong: 0,
    total: 300,
  },
} as const satisfies Record<
  MarkingPattern,
  {
    label: string;
    description: string;
    mcqCorrect: number;
    mcqWrong: number;
    numericalCorrect: number;
    numericalWrong: number;
    total: number;
  }
>;

export function chapterKey(subject: string, chapter: string): string {
  return `${subject}::${chapter}`;
}

export function normalize(str: string): string {
  return str.replace(/\s+/g, " ").trim().toLowerCase();
}
