"use client";

import {
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_HINT,
  FEEDBACK_STATUS_LABEL,
  statusTone,
  type FeedbackStatus,
} from "@/lib/feedback";

/**
 * Triage buttons. Every status is visible at once — the admin should be able to
 * see what the options are without opening a menu, and the current one is the
 * only one that looks switched on.
 */
export function FeedbackStatusChips({
  value,
  onChange,
  busy,
}: {
  value: FeedbackStatus;
  onChange: (status: FeedbackStatus) => void;
  busy?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Feedback status">
      {FEEDBACK_STATUSES.map((status) => {
        const active = status === value;
        const tone = statusTone(status);
        return (
          <button
            key={status}
            type="button"
            aria-pressed={active}
            title={FEEDBACK_STATUS_HINT[status]}
            onClick={() => {
              if (!active && !busy) onChange(status);
            }}
            disabled={busy || active}
            className="rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors disabled:cursor-default"
            style={{
              backgroundColor: active ? tone.bg : "transparent",
              borderColor: active ? tone.fg : "var(--border)",
              color: active ? tone.fg : "var(--muted)",
              opacity: busy && !active ? 0.5 : 1,
            }}
          >
            {FEEDBACK_STATUS_LABEL[status]}
          </button>
        );
      })}
    </div>
  );
}

/** A single status label, for lists and badges. */
export function FeedbackStatusBadge({ status }: { status: FeedbackStatus }) {
  const tone = statusTone(status);
  return (
    <span
      className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
      style={{ backgroundColor: tone.bg, color: tone.fg }}
    >
      {FEEDBACK_STATUS_LABEL[status]}
    </span>
  );
}
