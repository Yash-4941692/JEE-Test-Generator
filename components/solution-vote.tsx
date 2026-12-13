"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { voteSolution, type SolutionVoteOutcome } from "@/lib/api-client";
import { Icon } from "./icons";
import { Spinner } from "./ui";

/**
 * The same "Correct / Not correct" verdict the mock has always used, in the small
 * size the solutions list needs.
 *
 * One vote per student, and it cannot be changed — the same rule as the panel, so
 * a verdict means the same thing wherever it was cast. More "not correct" than
 * "correct" removes the solution and the next reader gets a fresh one, which is
 * why there is no separate "report" button: this *is* the report.
 */

const COPY: Record<SolutionVoteOutcome | "error" | "signed_out", string> = {
  saved: "Thank you — saved for every reader.",
  kept: "Thank you — your vote is counted.",
  deleted: "Thank you — it is removed, and the next reader gets a fresh one.",
  not_saved: "Thank you — noted.",
  unsaveable: "Thank you — noted.",
  conflict: "Another student has just saved a solution here. Reopen it to read theirs.",
  no_solution: "This solution has since been removed.",
  already_voted: "You have already had your say on this one.",
  missing: "That question is no longer in the bank.",
  error: "Could not record your vote. Try again in a moment.",
  signed_out: "Sign in to vote on a solution.",
};

export function SolutionVote({
  questionId,
  solution,
  signature,
  compact = true,
}: {
  questionId: string;
  solution: string;
  signature?: string;
  compact?: boolean;
}) {
  const { user } = useAuth();
  const [choice, setChoice] = useState<"correct" | "wrong" | null>(null);
  const [busy, setBusy] = useState<"correct" | "wrong" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function send(verdict: "correct" | "wrong") {
    if (!user) {
      setMessage(COPY.signed_out);
      return;
    }
    setBusy(verdict);
    setMessage(null);
    try {
      const result = await voteSolution({ id: questionId, verdict, solution, signature });
      setChoice(verdict);
      setMessage(COPY[result.outcome] ?? COPY.kept);
    } catch {
      setMessage(COPY.error);
    } finally {
      setBusy(null);
    }
  }

  if (choice) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] font-medium"
        style={{ color: choice === "correct" ? "var(--success)" : "var(--danger)" }}
        aria-live="polite"
      >
        <Icon name={choice === "correct" ? "check" : "x"} size={11} />
        {choice === "correct" ? "Correct" : "Not correct"}
        {message ? <span className="muted" style={{ color: "var(--muted)" }}> · {message}</span> : null}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        className="btn btn-ghost btn-sm px-1.5 py-0.5 text-[11px]"
        onClick={() => void send("correct")}
        disabled={busy !== null}
        title="This solution is correct"
        aria-label="Mark this solution correct"
        style={{ color: "var(--success)" }}
      >
        {busy === "correct" ? <Spinner size={11} /> : <Icon name="check" size={12} />}
        {compact ? null : " Correct"}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm px-1.5 py-0.5 text-[11px]"
        onClick={() => void send("wrong")}
        disabled={busy !== null}
        title="This solution is wrong — enough votes remove it"
        aria-label="Mark this solution not correct"
        style={{ color: "var(--danger)" }}
      >
        {busy === "wrong" ? <Spinner size={11} /> : <Icon name="x" size={12} />}
        {compact ? null : " Not correct"}
      </button>
      {message ? <span className="text-[11px] muted">{message}</span> : null}
    </span>
  );
}
