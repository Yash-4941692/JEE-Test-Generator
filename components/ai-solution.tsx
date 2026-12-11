"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MathText } from "./math-text";
import { Icon } from "./icons";
import { Spinner } from "./ui";
import { requestSolutions, type AiSolutionItem } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

type Phase = "idle" | "writing" | "ready" | "withheld" | "unreachable";

/**
 * At most two solution requests run at once. A report can hold dozens of
 * questions; queueing keeps a burst of clicks from tripping the model's
 * per-minute quota (the usual cause of "AI busy").
 */
const MAX_CONCURRENT = 2;
let active = 0;
const waiting: Array<() => void> = [];

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  try {
    return await task();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

/** Calm, non-technical copy. Provider errors are never shown to a student. */
const UNREACHABLE_COPY =
  "The worked solution is taking longer than usual. Close this and open it again in a moment — it will be here.";

export function AiSolution({ questionId, officialAnswer }: { questionId: string; officialAnswer: string }) {
  const { user, loading: authLoading } = useAuth();
  const [phase, setPhase] = useState<Phase>("idle");
  const [item, setItem] = useState<AiSolutionItem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const alive = useRef(true);

  const run = useCallback(async () => {
    if (authLoading) return;
    if (!user) {
      setPhase("idle");
      return;
    }

    setPhase("writing");

    // The server already retries internally (model chain + quota backoff). These two
    // extra passes absorb a longer spike so the student almost never sees a failure.
    const waits = [0, 3000, 8000];
    for (const wait of waits) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (!alive.current) return;

      try {
        const { items, retryable, error } = await withSlot(() => requestSolutions([questionId]));
        if (!alive.current) return;

        const found = items.find((entry) => entry.id === questionId);
        if (found) {
          setItem(found);
          setPhase(found.status === "unavailable" ? "withheld" : "ready");
          return;
        }
        if (!retryable && error) {
          setPhase("unreachable");
          return;
        }
      } catch {
        // Network hiccup or an expired session — try again quietly, then stay calm.
      }
    }
    if (alive.current) setPhase("unreachable");
  }, [authLoading, questionId, user]);

  useEffect(() => {
    alive.current = true;
    void run();
    return () => {
      alive.current = false;
    };
  }, [run, attempt]);

  const retry = () => {
    setPhase("writing");
    setItem(null);
    setAttempt((value) => value + 1);
  };

  if (!authLoading && !user) {
    return <p className="text-xs muted">Sign in to view the worked solution.</p>;
  }

  if (phase === "idle" || phase === "writing") {
    return (
      <div className="space-y-1.5" aria-live="polite">
        <p className="flex items-center gap-1.5 text-xs" style={{ color: "var(--primary)" }}>
          <Spinner size={12} /> Writing the step-by-step solution…
        </p>
        <div className="h-2 w-11/12 rounded-full" style={{ backgroundColor: "var(--surface-3)" }} />
        <div className="h-2 w-4/5 rounded-full" style={{ backgroundColor: "var(--surface-3)" }} />
        <div className="h-2 w-2/3 rounded-full" style={{ backgroundColor: "var(--surface-3)" }} />
      </div>
    );
  }

  if (phase === "withheld") {
    return (
      <div className="space-y-1">
        <p className="text-xs muted">{item?.note || "A worked solution is not available for this question."}</p>
        <p className="text-xs muted">
          Official answer: <strong style={{ color: "var(--success)" }}>{officialAnswer}</strong>
        </p>
      </div>
    );
  }

  if (phase === "unreachable") {
    return (
      <div className="space-y-1.5">
        <p className="text-xs muted">{UNREACHABLE_COPY}</p>
        <button className="btn btn-ghost btn-sm px-0 text-xs" onClick={retry} style={{ color: "var(--primary)" }}>
          <Icon name="refresh" size={12} /> Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <MathText text={item?.solution_latex ?? ""} as="div" />
      <p className="flex items-center gap-1 text-[10px] muted">
        <Icon name="sparkles" size={10} />
        AI-written · checked against the official answer key
      </p>
    </div>
  );
}
