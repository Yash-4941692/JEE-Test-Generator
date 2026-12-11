/** Shared shapes for the admin publish route (Bulk JSON import and manual entry). */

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

