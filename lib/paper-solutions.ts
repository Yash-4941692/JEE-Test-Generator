"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { requestSolutions } from "./api-client";
import type { Question } from "./types";

/**
 * /api/solutions refuses more than three ids per call, so a paper is written
 * three at a time. Sending the whole paper at once is a 400, not a batch.
 */
export const SOLUTIONS_PER_CALL = 3;

/** A pause between batches keeps a 25-question paper inside the model's quota. */
const BETWEEN_BATCHES_MS = 700;
/** One quiet retry absorbs the usual "model is busy for a few seconds" spike. */
const RETRY_AFTER_MS = 4000;

export interface PaperSolution {
  latex: string;
  /**
   * Stored in the bank before this run. Those are the only solutions the paper
   * calls verified — text written during this run is shown plainly, without any
   * label, because nothing has checked it yet.
   */
  verified: boolean;
  /** bank = was already stored; written = produced by this run. */
  source: "bank" | "written";
  /** Proof the text came from our server, needed to store a vote on a draft. */
  signature?: string;
}

export interface SolutionsRun {
  phase: "idle" | "running" | "finished" | "stopped";
  /** Questions that had no stored solution when the run started. */
  total: number;
  done: number;
  written: number;
  failed: number;
  /** Question ids in the batch being written right now. */
  current: string[];
  message: string | null;
}

const IDLE_RUN: SolutionsRun = {
  phase: "idle",
  total: 0,
  done: 0,
  written: 0,
  failed: 0,
  current: [],
  message: null,
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Any work a solution that the bank already stores, whatever produced it. */
export function storedSolution(question: Question): PaperSolution | null {
  const latex = question.solution_latex?.trim();
  if (!latex) return null;
  return { latex, verified: true, source: "bank" };
}

/**
 * Writes every worked solution a paper is missing, one batch at a time, and
 * reports progress as it goes. Solutions already in the bank are used as-is —
 * they are never re-written, and they are what the paper prints as verified.
 */
export function usePaperSolutions(questions: Question[], canWrite: boolean) {
  /** Only what this run wrote; the bank's own text is merged in below. */
  const [written, setWritten] = useState<Record<string, PaperSolution>>({});
  const [run, setRun] = useState<SolutionsRun>(IDLE_RUN);
  const cancelRef = useRef(false);
  const runningRef = useRef(false);

  // Derived during render, never seeded by an effect: for one frame an effect
  // would report every question as missing and paint "25 to write" over a paper
  // whose solutions are all stored.
  const entries = useMemo(() => {
    const merged: Record<string, PaperSolution> = {};
    for (const question of questions) {
      const solution = written[question.id] ?? storedSolution(question);
      if (solution) merged[question.id] = solution;
    }
    return merged;
  }, [questions, written]);

  const missing = useMemo(
    () => questions.filter((question) => !entries[question.id]).map((question) => question.id),
    [entries, questions],
  );

  const writeMissing = useCallback(async (): Promise<{ allDone: boolean; failed: number }> => {
    if (runningRef.current) return { allDone: false, failed: 0 };

    const pending = questions.filter((question) => !entries[question.id]).map((question) => question.id);
    if (!pending.length) return { allDone: true, failed: 0 };

    if (!canWrite) {
      setRun({
        ...IDLE_RUN,
        total: pending.length,
        failed: pending.length,
        message:
          "Sign in to have the missing solutions written. Everything already stored in the bank still prints, and the answer key covers the rest.",
      });
      return { allDone: false, failed: pending.length };
    }

    runningRef.current = true;
    cancelRef.current = false;

    const total = pending.length;
    let done = 0;
    let written = 0;
    let failed = 0;
    let message: string | null = null;

    setRun({
      phase: "running",
      total,
      done,
      written,
      failed,
      current: pending.slice(0, SOLUTIONS_PER_CALL),
      message: null,
    });

    try {
      for (let index = 0; index < pending.length; index += SOLUTIONS_PER_CALL) {
        if (cancelRef.current) break;
        const batch = pending.slice(index, index + SOLUTIONS_PER_CALL);
        setRun((prev) => ({ ...prev, current: batch }));

        let returned: Awaited<ReturnType<typeof requestSolutions>>["items"] = [];
        let attempted = batch;

        // Two passes at most: the second one asks again only for the ids the
        // first pass did not answer, and only when the failure looks transient.
        for (let pass = 0; pass < 2 && attempted.length > 0; pass += 1) {
          if (cancelRef.current) break;
          let response: Awaited<ReturnType<typeof requestSolutions>>;
          try {
            response = await requestSolutions(attempted);
          } catch {
            message = "The solution service could not be reached. Try again in a moment.";
            break;
          }

          returned = [...returned, ...response.items];
          const answered = new Set(returned.map((item) => item.id));
          attempted = batch.filter((id) => !answered.has(id));

          if (!attempted.length) break;
          if (!response.retryable) {
            message = response.error ?? "Some solutions could not be written just now.";
            break;
          }
          message = "The solution writer is busy — retrying.";
          await sleep(RETRY_AFTER_MS);
        }

        const fresh: Record<string, PaperSolution> = {};
        const answeredIds = new Set(returned.map((item) => item.id));

        for (const item of returned) {
          if (item.status === "unavailable" || !item.solution_latex?.trim()) {
            failed += 1;
            if (item.note) message = item.note;
            continue;
          }
          const stored = Boolean(item.official || item.confirmed);
          fresh[item.id] = {
            latex: item.solution_latex,
            signature: item.signature,
            // A solution another reader stored while this run was going is
            // verified; text this run wrote is not.
            verified: stored,
            source: stored ? "bank" : "written",
          };
          written += 1;
        }

        // Anything the server never answered counts as not written, so the
        // retry button comes back instead of the paper claiming a full set.
        for (const id of batch) {
          if (!answeredIds.has(id) && !fresh[id]) failed += 1;
        }

        done += batch.length;
        if (Object.keys(fresh).length) setWritten((prev) => ({ ...prev, ...fresh }));
        setRun((prev) => ({ ...prev, done, written, failed, message }));

        if (cancelRef.current) break;
        if (index + SOLUTIONS_PER_CALL < pending.length) await sleep(BETWEEN_BATCHES_MS);
      }
    } finally {
      runningRef.current = false;
      const stopped = cancelRef.current;
      if (!stopped && failed === 0) message = null;
      setRun((prev) => ({
        ...prev,
        phase: stopped ? "stopped" : "finished",
        current: [],
        message: stopped && !message ? "Stopped. Press again to finish the rest." : message,
      }));
    }

    return { allDone: failed === 0, failed };
  }, [canWrite, entries, questions]);

  const cancel = useCallback(() => {
    cancelRef.current = true;
  }, []);

  return { entries, missing, run, writeMissing, cancel };
}
