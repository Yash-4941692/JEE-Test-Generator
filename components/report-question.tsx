"use client";

import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { Modal } from "./ui";
import { MAX_FEEDBACK_LENGTH, submitFeedback } from "@/lib/feedback";
import type { Question } from "@/lib/types";

/**
 * Reporting a question is one click away from the paper and from the solutions
 * list. The report is an ordinary content feedback entry, so it lands in the
 * same queue the admin already triages, and it carries the question id so the
 * report can be acted on without asking anyone what "Q14" meant.
 */
const QUICK: { id: string; label: string; text: string }[] = [
  { id: "key", label: "Answer key is wrong", text: "The answer key looks wrong. " },
  { id: "solution", label: "Solution is wrong", text: "The worked solution is wrong: " },
  { id: "question", label: "Question is mistyped", text: "The question text has a mistake: " },
];

export function ReportQuestionModal({
  question,
  paperTitle,
  onClose,
}: {
  question: Question | null;
  paperTitle?: string;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each open starts clean; leftovers from the previous question would be sent
  // against the wrong id.
  useEffect(() => {
    setDetail("");
    setSent(false);
    setError(null);
    setSending(false);
  }, [question?.id]);

  async function send() {
    if (!question) return;
    setSending(true);
    setError(null);
    try {
      const context = [
        `Question ${question.id} · ${question.subject} · ${question.chapter}`,
        paperTitle ? `Paper: ${paperTitle}` : null,
      ]
        .filter(Boolean)
        .join("\n");
      const body = detail.trim() || "Reported from the paper without extra detail.";
      await submitFeedback({
        kind: "content",
        message: `${context}\n\n${body}`.slice(0, MAX_FEEDBACK_LENGTH),
        page: `${window.location.pathname}#${question.id}`,
      });
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the report.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      open={Boolean(question)}
      onClose={() => {
        if (!sending) onClose();
      }}
      title="Mark this question wrong"
      description={
        question ? (
          <span className="text-xs">
            {question.id} · {question.subject} · {question.chapter}
          </span>
        ) : undefined
      }
      footer={
        sent ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            Close
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={sending}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void send()} disabled={sending}>
              {sending ? "Sending…" : "Send report"}
            </button>
          </>
        )
      }
    >
      {sent ? (
        <div className="flex items-start gap-2 rounded-lg p-3 text-sm" style={{ backgroundColor: "var(--success-soft)" }}>
          <Icon name="check" size={16} style={{ color: "var(--success)" }} />
          <span>
            Thank you — the report reached the admin with this question&apos;s id attached. You can keep studying;
            nothing else changed.
          </span>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm muted">
            Say what is wrong. The question id travels with the report, so it goes straight to the fix list.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK.map((option) => (
              <button
                key={option.id}
                type="button"
                className="badge"
                onClick={() => setDetail((prev) => (prev.startsWith(option.text) ? prev.slice(option.text.length) : option.text + prev))}
              >
                {option.label}
              </button>
            ))}
          </div>
          <label className="block">
            <span className="label mb-1 block">What is wrong?</span>
            <textarea
              className="input min-h-28 w-full resize-y"
              value={detail}
              maxLength={MAX_FEEDBACK_LENGTH}
              onChange={(e) => setDetail(e.target.value)}
              placeholder="The solution takes a wrong sign in step 2, so the final answer should be 12, not 21."
            />
          </label>
          {error && (
            <p className="rounded-lg px-2.5 py-2 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
              {error}
            </p>
          )}
          <p className="text-[11px] muted">Works without an account — but sign in if you want to follow the status.</p>
        </div>
      )}
    </Modal>
  );
}
