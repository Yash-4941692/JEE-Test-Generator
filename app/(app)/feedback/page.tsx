"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  FEEDBACK_KINDS,
  MAX_FEEDBACK_LENGTH,
  kindLabel,
  listMyFeedback,
  submitFeedback,
  type FeedbackEntry,
  type FeedbackKind,
} from "@/lib/feedback";
import { cn, formatDateTime } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { FeedbackStatusBadge } from "@/components/feedback-status";
import { Notice, SectionHeader, Spinner } from "@/components/ui";

/**
 * Where a student says what is wrong or what would help. No account needed — a
 * broken question is usually noticed mid-paper.
 */
export default function FeedbackPage() {
  const pathname = usePathname();
  const { user, loading: authLoading } = useAuth();
  const [kind, setKind] = useState<FeedbackKind>("improvement");
  const [message, setMessage] = useState("");
  const [where, setWhere] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState<FeedbackEntry[]>([]);

  const loadMine = useCallback(async () => {
    try {
      setMine(await listMyFeedback());
    } catch {
      /* the form still works if the list does not load */
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    void loadMine();
  }, [authLoading, loadMine, user?.id]);

  // The page you came from is the most useful "where" — asking people to retype
  // it is how you get reports that say "/feedback" and nothing else.
  useEffect(() => {
    try {
      const referrer = new URL(document.referrer);
      if (referrer.origin === window.location.origin && referrer.pathname !== pathname) {
        setWhere(`${referrer.pathname}${referrer.search}`);
      }
    } catch {
      /* no referrer, or not a URL — leave the field empty */
    }
  }, [pathname]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSent(false);
    setSending(true);
    try {
      await submitFeedback({ kind, message, page: where.trim() || null });
      setMessage("");
      setWhere("");
      setSent(true);
      await loadMine();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your feedback.");
    } finally {
      setSending(false);
    }
  }

  const remaining = MAX_FEEDBACK_LENGTH - message.length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Feedback &amp; issue reports</h1>
        <p className="mt-1 text-sm muted">
          Tell me what is broken, what is wrong with a question, or what would make the app better. Every
          report is read.
        </p>
      </div>

      {sent && (
        <Notice tone="success" icon="check" title="Thanks — that reached me">
          {user
            ? "You will see the status of this report below as it moves."
            : "You are browsing as a guest, so this report is send-only — sign in next time to follow its status."}
        </Notice>
      )}
      {error && (
        <Notice tone="danger" icon="alert" title="Could not send">
          {error}
        </Notice>
      )}

      <form onSubmit={send} className="card space-y-4 p-5">
        <div>
          <p className="label mb-1.5">What is this about?</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {FEEDBACK_KINDS.map((option) => {
              const active = kind === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setKind(option.id)}
                  aria-pressed={active}
                  className={cn("rounded-xl border p-3 text-left transition-all")}
                  style={{
                    borderColor: active ? "var(--primary)" : "var(--border)",
                    backgroundColor: active ? "var(--primary-soft)" : "var(--surface-2)",
                  }}
                >
                  <span
                    className="flex items-center gap-2 text-sm font-semibold"
                    style={{ color: active ? "var(--primary)" : undefined }}
                  >
                    <span
                      className="grid h-4 w-4 place-items-center rounded-full border"
                      style={{ borderColor: active ? "var(--primary)" : "var(--border-strong)" }}
                    >
                      {active && (
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--primary)" }} />
                      )}
                    </span>
                    {option.label}
                  </span>
                  <span className="mt-1 block text-[11px] leading-relaxed muted">{option.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="label mb-1.5" htmlFor="feedback-message">
            Your message
          </label>
          <textarea
            id="feedback-message"
            className="textarea min-h-32"
            value={message}
            maxLength={MAX_FEEDBACK_LENGTH}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={
              kind === "content"
                ? "Which question, and what did the original paper say? A question id or the chapter helps a lot."
                : kind === "bug"
                  ? "What did you do, what happened, and what did you expect?"
                  : "What would make this better for you?"
            }
          />
          <div className="mt-1 flex justify-between text-[11px] muted">
            <span>Be as specific as you can — it is the difference between a fix and a guess.</span>
            <span className="tabular">{remaining} left</span>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label mb-1.5" htmlFor="feedback-where">
              Where were you? <span className="font-normal muted">(optional)</span>
            </label>
            <input
              id="feedback-where"
              className="input"
              value={where}
              onChange={(e) => setWhere(e.target.value)}
              placeholder="e.g. /paper/… or the question id"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              className="btn btn-primary w-full"
              disabled={sending || message.trim().length < 3}
            >
              {sending ? <Spinner size={15} /> : <Icon name="mail" size={15} />}
              {sending ? "Sending…" : "Send feedback"}
            </button>
          </div>
        </div>

        <p className="text-[11px] muted">
          {user ? (
            <>
              Sent as <strong>{user.email}</strong> — the status of your reports appears below.
            </>
          ) : (
            <>
              Sending as a guest.{" "}
              <Link href="/login?next=/feedback" className="link">
                Sign in
              </Link>{" "}
              if you want to follow the status of what you send.
            </>
          )}
        </p>
      </form>

      {user && (
        <section className="space-y-3">
          <SectionHeader
            title="Your reports"
            subtitle="Only you and the admin can see these. Status changes as they are triaged."
          />
          {mine.length === 0 ? (
            <p className="text-sm muted">Nothing sent yet.</p>
          ) : (
            <ul className="space-y-2">
              {mine.map((entry) => (
                <li key={entry.id} className="card p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="badge">{kindLabel(entry.kind)}</span>
                    <FeedbackStatusBadge status={entry.status} />
                    <span className="ml-auto text-[11px] muted">{formatDateTime(entry.created_at)}</span>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm">{entry.message}</p>
                  {entry.page ? <p className="mt-1 text-[11px] muted">Page: {entry.page}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
