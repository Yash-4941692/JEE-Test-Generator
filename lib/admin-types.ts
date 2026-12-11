/** Shared shapes for the admin publish route (Bulk JSON import and manual entry). */

export interface PublishError {
  index: number;
  id?: string;
  message: string;
}

export interface DifficultyMix {
  Easy: number;
  Moderate: number;
  Hard: number;
}

export interface PublishResult {
  ok: boolean;
  inserted: number;
  updated: number;
  total: number;
  /** How the imported rows were tagged, so a flattened bank is visible at once. */
  difficultyMix?: DifficultyMix;
  /** Raw difficulty values the importer could not interpret (stored as Moderate). */
  unrecognisedDifficulties?: string[];
}
