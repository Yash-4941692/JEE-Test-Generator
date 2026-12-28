"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MathText } from "./math-text";
import { Icon } from "./icons";
import { Spinner } from "./ui";
import {
  requestSolutions,
  rewriteWrittenSolution,
  voteSolution,
  type AiSolutionItem,
  type SolutionVoteOutcome,
} from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { isBonusAnswer } from "@/lib/scoring";

type Phase = "idle" | "writing" | "ready" | "withheld" | "unreachable";
type Verdict = "correct" | "wrong";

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

/**
 * Solutions already fetched in this page session, keyed by question id.
 *
 * Without this, closing a panel and opening it again starts from nothing: the
 * question object handed to the card is a snapshot from page load, so the panel
 * asked the server again and (while that round trip ran) told the student it was
 * "writing" a solution that had in fact been stored minutes ago. A stored
 * solution now reappears instantly, and the server is still consulted quietly so
 * a verdict or a deletion by other students wins.
 */
const sessionSolutions = new Map<string, AiSolutionItem>();

/** Calm, non-technical copy. Provider errors are never shown to a student. */
const UNREACHABLE_COPY =
  "The worked solution is taking longer than usual. Close this and open it again in a moment — it will be here.";

/** Every path ends with a thank-you: the students are the ones improving the bank. */
function feedbackCopy(outcome: SolutionVoteOutcome | "error", verdict: Verdict): string {
  switch (outcome) {
    case "saved":
      return "Thank you — saved. Everyone who opens this question from now on gets this solution.";
    case "kept":
      return verdict === "correct"
        ? "Thank you — your vote is counted."
        : "Thank you — noted. The solution stays for now; it is removed once more students say it is wrong than right.";
    case "deleted":
      return "Thank you — more students said this solution is wrong than right, so it has been removed. The next student gets a freshly written one.";
    case "not_saved":
      return "Thank you — this one won't be stored. The next student gets a freshly written solution.";
    case "conflict":
      return "Thank you — another student has just saved a solution for this question. Reopen it to read theirs.";
    case "no_solution":
      return "Thank you — this solution has since been removed.";
    case "already_voted":
      return "Thank you — you have already had your say on this solution. It only changes when other students disagree.";
    case "missing":
      return "Thank you — that question is no longer in the bank.";
    default:
      return "Thank you for checking — we couldn't store your vote just now. Try once more in a moment.";
  }
}

export function AiSolution({
  questionId,
  officialAnswer,
  initialSolution,
  initialOfficial = false,
}: {
  questionId: string;
  officialAnswer: string;
  /** A solution already stored for this question (official, or confirmed by a student). */
  initialSolution?: string;
  initialOfficial?: boolean;
}) {
  const { user, isAdmin, loading: authLoading } = useAuth();
  const remembered = sessionSolutions.get(questionId) ?? null;
  const seed: AiSolutionItem | null = remembered
    ? remembered
    : initialSolution
      ? { id: questionId, status: "cached", solution_latex: initialSolution }
      : null;
  // A ref, not state: the value must not change when the cache fills up later,
  // or `run` would change identity and fire a second request.
  const hasTextAtMount = useRef(Boolean(seed)).current;
  const [phase, setPhase] = useState<Phase>(seed ? "ready" : "idle");
  const [item, setItem] = useState<AiSolutionItem | null>(seed);
  const [openingForAWhile, setOpeningForAWhile] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [myVote, setMyVote] = useState<Verdict | null>(null);
  const [locked, setLocked] = useState(false);
  const [voting, setVoting] = useState<Verdict | null>(null);
  const [feedback, setFeedback] = useState<{ outcome: SolutionVoteOutcome | "error"; verdict: Verdict } | null>(null);
  const [removed, setRemoved] = useState(false);
  const [tally, setTally] = useState<{ correct: number; wrong: number } | null>(null);
  /** Owner-only: send this solution back for a formatting pass. */
  const [rewriting, setRewriting] = useState(false);
  const [note, setNote] = useState("");
  const [rewriteMessage, setRewriteMessage] = useState<string | null>(null);
  const alive = useRef(true);

  const run = useCallback(async () => {
    if (authLoading) return;
    if (!user) {
      // A stored solution is still readable; only voting needs an account.
      setPhase(initialSolution || hasTextAtMount ? "ready" : "idle");
      return;
    }

    if (!hasTextAtMount) setPhase("writing");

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
          if (found.status !== "unavailable") sessionSolutions.set(questionId, found);
          if (found.your_verdict) {
            setMyVote(found.your_verdict);
            setLocked(true);
          }
          if (found.status === "unavailable") {
            // A stored solution that was removed by the vote since this page
            // loaded must not stay on screen — the votes are the reason it went.
            if (hasTextAtMount) {
              setRemoved(true);
              setPhase("ready");
            } else {
              setPhase("withheld");
            }
          } else {
            setPhase("ready");
          }
          return;
        }
        if (!retryable && error) {
          if (!hasTextAtMount) setPhase("unreachable");
          return;
        }
      } catch {
        // Network hiccup or an expired session — try again quietly, then stay calm.
      }
    }
    if (alive.current && !hasTextAtMount) setPhase("unreachable");
  }, [authLoading, hasTextAtMount, initialSolution, questionId, user]);

  // A stored solution comes back in well under a second; only a genuinely new
  // one takes long enough to be described as "writing".
  useEffect(() => {
    if (phase !== "writing") {
      setOpeningForAWhile(false);
      return;
    }
    const timer = setTimeout(() => setOpeningForAWhile(true), 5000);
    return () => clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    alive.current = true;
    void run();
    return () => {
      alive.current = false;
    };
  }, [run, attempt]);

  /**
   * The owner reading a solution and asking for better typesetting, from the
   * question itself — the same call the admin bank offers, so "improve
   * formatting" is wherever the solution is, not only on one page.
   */
  const reformat = useCallback(async () => {
    if (rewriting) return;
    setRewriting(true);
    setRewriteMessage(null);
    try {
      const result = await rewriteWrittenSolution(questionId, note);
      setItem((current) => {
        if (!current) return current;
        const next: AiSolutionItem = {
          ...current,
          status: "cached",
          solution_latex: result.row.solution,
          signature: undefined,
          confirmed: result.row.status === "ai_confirmed",
        };
        sessionSolutions.set(questionId, next);
        return next;
      });
      setNote("");
      setRewriteMessage(result.note);
    } catch (error) {
      setRewriteMessage(error instanceof Error ? error.message : "Could not rewrite this solution.");
    } finally {
      setRewriting(false);
    }
  }, [note, questionId, rewriting]);

  const retry = () => {
    setOpeningForAWhile(false);
    setPhase("writing");
    setItem(null);
    setAttempt((value) => value + 1);
  };

  const cast = useCallback(
    async (verdict: Verdict) => {
      if (voting) return;
      setVoting(verdict);
      try {
        // Only text that is not stored yet needs the signature that proves we wrote it.
        const fresh = item?.status === "ai_verified";
        const result = await voteSolution({
          id: questionId,
          verdict,
          solution: fresh ? item?.solution_latex : undefined,
          signature: fresh ? item?.signature : undefined,
        });
        if (!alive.current) return;
        // One vote per student per solution: the buttons never come back.
        setMyVote(verdict);
        setLocked(true);
        setTally(result.correct || result.wrong ? { correct: result.correct, wrong: result.wrong } : null);
        setFeedback({ outcome: result.outcome, verdict });
        if (result.outcome === "deleted" || result.outcome === "no_solution") {
          setRemoved(true);
          sessionSolutions.delete(questionId);
        }
        // The text just became the question's stored solution: from here the
        // panel and any further vote treat it as a stored one.
        if (result.outcome === "saved") {
          setItem((current) => {
            const next = current ? { ...current, status: "cached" as const, signature: undefined, your_verdict: verdict } : current;
            if (next) sessionSolutions.set(questionId, next);
            return next;
          });
        } else {
          setItem((current) => {
            if (!current) return current;
            const next = { ...current, your_verdict: verdict };
            sessionSolutions.set(questionId, next);
            return next;
          });
        }
      } catch {
        if (alive.current) setFeedback({ outcome: "error", verdict });
      } finally {
        if (alive.current) setVoting(null);
      }
    },
    [item, questionId, voting],
  );

  if (!authLoading && !user && !item) {
    return <p className="text-xs muted">Sign in to view the worked solution.</p>;
  }

  if (phase === "idle" || phase === "writing") {
    return (
      <div className="space-y-1.5" aria-live="polite">
        <p className="flex items-center gap-1.5 text-xs" style={{ color: "var(--primary)" }}>
          <Spinner size={12} />
          {openingForAWhile
            ? "No solution is stored for this question yet, so it is being written now — about 15 seconds."
            : "Opening the worked solution…"}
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
        {isBonusAnswer(officialAnswer) ? (
          <p className="text-xs muted">
            This question was withdrawn by the paper — full marks went to everyone, so no answer here can be marked wrong.
          </p>
        ) : (
          <p className="text-xs muted">
            Official answer: <strong style={{ color: "var(--success)" }}>{officialAnswer}</strong>
          </p>
        )}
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

  const text = item?.solution_latex ?? initialSolution ?? "";
  const stored = item?.status === "cached";
  const official = Boolean(item?.official ?? initialOfficial);
  const confirmed = Boolean(item?.confirmed);
  const voted = locked || myVote !== null;

  if (removed) {
    return (
      <div className="space-y-1" aria-live="polite">
        <p className="text-xs" style={{ color: "var(--success)" }}>
          {feedbackCopy(feedback?.outcome ?? "deleted", feedback?.verdict ?? "wrong")}
        </p>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-2">
      <MathText text={text} as="div" className="ai-solution-body" />

      {isAdmin && stored && !official ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            className="input w-full sm:w-56"
            placeholder="What should change? (optional)"
            value={note}
            disabled={rewriting}
            onChange={(event) => setNote(event.target.value)}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={rewriting}
            title="Ask a provider to re-set this solution: same numbers, same answer, better typesetting"
            onClick={() => void reformat()}
          >
            {rewriting ? <Spinner size={12} /> : <Icon name="sparkles" size={12} />} Improve formatting
          </button>
          {rewriteMessage ? <span className="text-[10px] muted">{rewriteMessage}</span> : null}
        </div>
      ) : null}

      {official ? (
        <p className="flex items-center gap-1 text-[10px] muted">
          <Icon name="shield" size={10} /> Official solution from the source paper
        </p>
      ) : (
        <>
          <p className="flex items-center gap-1 text-[10px] muted">
            {isBonusAnswer(officialAnswer) ? (
              <>
                <Icon name="info" size={10} /> Bonus question · the working is shown, but there is no answer key to check it
                against
              </>
            ) : stored && confirmed ? (
              <>
                <Icon name="check" size={10} /> Saved solution · confirmed by a student, checked against the answer key
              </>
            ) : stored ? (
              <>
                <Icon name="sparkles" size={10} /> Saved solution · written and checked against the official answer key
              </>
            ) : (
              <>
                <Icon name="sparkles" size={10} /> AI-written · checked against the official answer key
              </>
            )}
          </p>

          {user ? (
            voted ? (
              <div
                className="flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2"
                style={{ borderColor: "var(--border)" }}
              >
                <span
                  className="inline-flex items-center gap-1 text-xs font-medium"
                  style={{ color: myVote === "correct" ? "var(--success)" : "var(--danger)" }}
                >
                  <Icon name={myVote === "correct" ? "check" : "x"} size={12} />
                  You marked this {myVote === "correct" ? "correct" : "not correct"}
                </span>
                {tally && (tally.correct > 0 || tally.wrong > 0) ? (
                  <span className="text-[10px] muted">
                    {tally.correct} correct · {tally.wrong} not correct
                  </span>
                ) : null}
                <p className="w-full text-[10px] muted" aria-live="polite">
                  {feedback
                    ? feedbackCopy(feedback.outcome, feedback.verdict)
                    : "Thank you — your verdict is recorded. It cannot be changed; the solution is removed only when more students say it is wrong than right."}
                </p>
              </div>
            ) : (
              <div className="rounded-lg border p-2.5" style={{ borderColor: "var(--border)" }}>
                <p className="text-xs font-medium">Is this solution correct?</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={Boolean(voting)}
                    onClick={() => void cast("correct")}
                  >
                    {voting === "correct" ? <Spinner size={12} /> : <Icon name="check" size={13} />} Correct
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={Boolean(voting)}
                    onClick={() => void cast("wrong")}
                  >
                    {voting === "wrong" ? <Spinner size={12} /> : <Icon name="x" size={13} />} Not correct
                  </button>
                  <span className="text-[10px] muted">One vote per student — it cannot be changed afterwards.</span>
                </div>
                <p className="mt-1.5 text-[10px] muted" aria-live="polite">
                  {feedback
                    ? feedbackCopy(feedback.outcome, feedback.verdict)
                    : "Saying it is wrong counts too: a solution is removed once more students say it is wrong than right."}
                </p>
              </div>
            )
          ) : (
            <p className="text-[10px] muted">Sign in to say whether this solution is correct.</p>
          )}
        </>
      )}
    </div>
  );
}
