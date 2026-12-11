"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  feedbackCounts,
  isOpenStatus,
  kindLabel,
  listAllFeedback,
  setFeedbackStatus,
  type FeedbackEntry,
  type FeedbackStatus,
} from "@/lib/feedback";
import { formatDateTime, relativeTime } from "@/lib/utils";
import { FeedbackStatusChips } from "@/components/feedback-status";
import { Icon } from "@/components/icons";
import { EmptyState, Notice, SectionHeader, Spinner, Tabs } from "@/components/ui";

type Filter = "open" | "all" | FeedbackStatus;

/**
 * The owner's inbox: every report anyone sent, with the five states it can be
 * in. "Open" is the default because the useful question is almost never "show
 * me everything" but "what still needs me".
 */
export function FeedbackInbox() {
  const [entries, setEntries] = useState<FeedbackEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("open");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setEntries(await listAllFeedback());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the inbox.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => feedbackCounts(entries), [entries]);
  const openCount = useMemo(() => entries.filter((e) => isOpenStatus(e.status)).length, [entries]);

  const visible = useMemo(() => {
    if (filter === "all") return entries;
    if (filter === "open") return entries.filter((e) => isOpenStatus(e.status));
    return entries.filter((e) => e.status === filter);
  }, [entries, filter]);

  async function move(entry: FeedbackEntry, status: FeedbackStatus) {
    setBusyId(entry.id);
    setError(null);
    const previous = entry.status;
    setEntries((list) => list.map((e) => (e.id === entry.id ? { ...e, status } : e)));
    try {
      await setFeedbackStatus(entry.id, status);
    } catch (e) {
      setEntries((list) => list.map((x) => (x.id === entry.id ? { ...x, status: previous } : x)));
      setError(e instanceof Error ? e.message : "Could not change the status.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <SectionHeader
          title={
            <span className="flex items-center gap-2">
              <Icon name="mail" size={16} /> Feedback inbox
              {openCount > 0 && (
                <span className="badge badge-primary tabular">{openCount} open</span>
              )}
            </span>
          }
          subtitle="What students sent, newest first. Move each one to On it, Done, Unresolved or Not required."
        />
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          {loading ? <Spinner size={13} /> : <Icon name="refresh" size={13} />} Refresh
        </button>
      </div>

      {error && (
        <Notice tone="danger" icon="alert" title="Inbox problem">
          {error}
        </Notice>
      )}

      <Tabs
        value={filter}
        onChange={setFilter}
        tabs={[
          { id: "open", label: "Open", badge: openCount },
          { id: "all", label: "All", badge: counts.all },
          { id: "new", label: "New", badge: counts.new },
          { id: "in_progress", label: "On it", badge: counts.in_progress },
          { id: "done", label: "Done", badge: counts.done },
          { id: "unresolved", label: "Unresolved", badge: counts.unresolved },
          { id: "not_required", label: "Not required", badge: counts.not_required },
        ]}
      />

      {loading ? (
        <div className="flex items-center gap-2 py-8 text-sm muted">
          <Spinner size={15} /> Loading reports…
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon="mail"
          title={filter === "open" ? "Inbox clear" : "Nothing in this state"}
          description={
            filter === "open"
              ? "No report is waiting on you. New ones appear here the moment someone sends them."
              : "Report to this state from another filter, or wait for the next one."
          }
        />
      ) : (
        <ul className="space-y-2">
          {visible.map((entry) => {
            const who = entry.name || entry.email || "Guest";
            return (
              <li key={entry.id} className="card space-y-2.5 p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="badge">{kindLabel(entry.kind)}</span>
                  <span className="text-xs font-semibold">{who}</span>
                  {entry.email && entry.name ? (
                    <span className="text-[11px] muted">{entry.email}</span>
                  ) : null}
                  {!entry.email && (
                    <span className="text-[11px] muted">no account — cannot be replied to by email</span>
                  )}
                  <span className="ml-auto text-[11px] muted" title={formatDateTime(entry.created_at)}>
                    {relativeTime(entry.created_at)}
                  </span>
                </div>

                <p className="whitespace-pre-wrap text-sm leading-relaxed">{entry.message}</p>

                {entry.page ? (
                  <p className="text-[11px] muted">
                    <Icon name="clipboard" size={11} className="mr-1 inline" />
                    {entry.page}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: "var(--border)" }}>
                  <FeedbackStatusChips
                    value={entry.status}
                    busy={busyId === entry.id}
                    onChange={(status) => void move(entry, status)}
                  />
                  {busyId === entry.id && (
                    <span className="flex items-center gap-1.5 text-[11px] muted">
                      <Spinner size={12} /> Saving…
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
