"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  activityCounts,
  filterActivity,
  mergeActivity,
  type ActivityEntry,
  type ActivityFilter,
} from "@/lib/activity";
import { formatDateTime, relativeTime } from "@/lib/utils";
import { Icon } from "@/components/icons";
import { ConfirmModal, EmptyState, Notice, SectionHeader, Spinner, Tabs } from "@/components/ui";

/**
 * Everything you have made, in one place — the destination "See all" was
 * missing. Deleting happens here as well, so a paper or a mock can be removed
 * without opening it first.
 */
export default function ActivityPage() {
  const { store, user, loading: authLoading } = useAuth();
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ActivityEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [papers, attempts] = await Promise.all([store.listPapers(), store.listAttempts()]);
      setEntries(mergeActivity(papers, attempts));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your activity.");
    } finally {
      setLoading(false);
    }
  }, [store]);

  useEffect(() => {
    if (authLoading) return;
    setLoading(true);
    void load();
  }, [authLoading, load, user?.id]);

  const counts = useMemo(() => activityCounts(entries), [entries]);
  const visible = useMemo(() => filterActivity(entries, filter), [entries, filter]);

  async function remove() {
    if (!pending) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      if (pending.kind === "paper") await store.deletePaper(pending.id);
      else await store.deleteAttempt(pending.id);
      setEntries((list) => list.filter((entry) => !(entry.kind === pending.kind && entry.id === pending.id)));
      setPending(null);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Could not delete this item.");
    } finally {
      setDeleting(false);
    }
  }

  if (authLoading || loading) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm muted">
        <Spinner size={16} /> Loading your activity…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Activity</h1>
          <p className="mt-1 text-sm muted">
            Every paper you generated and every mock you attempted, newest first. Open one to revisit it, or
            delete it — the questions stay in the bank either way.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/generate" className="btn btn-secondary btn-sm">
            <Icon name="file" size={14} /> New paper
          </Link>
          <Link href="/mock" className="btn btn-primary btn-sm">
            <Icon name="timer" size={14} /> Sunday mock
          </Link>
        </div>
      </div>

      {error && (
        <Notice tone="danger" icon="alert" title="Could not load activity">
          {error}
        </Notice>
      )}

      <Tabs
        value={filter}
        onChange={setFilter}
        tabs={[
          { id: "all", label: "Everything", badge: counts.all },
          { id: "paper", label: "Papers", icon: "file", badge: counts.paper },
          { id: "mock", label: "Mocks", icon: "timer", badge: counts.mock },
        ]}
      />

      {visible.length === 0 ? (
        <EmptyState
          icon={filter === "mock" ? "timer" : "file"}
          title={
            filter === "mock"
              ? "No mock attempts yet"
              : filter === "paper"
                ? "No papers yet"
                : "Nothing here yet"
          }
          description={
            filter === "all"
              ? "Generate a paper or attempt a Sunday mock and it will appear here."
              : "Switch the filter to Everything to see what you have."
          }
          action={
            <Link href={filter === "mock" ? "/mock" : "/generate"} className="btn btn-primary btn-sm">
              {filter === "mock" ? "Set up a mock" : "Generate a paper"} <Icon name="arrowRight" size={14} />
            </Link>
          }
        />
      ) : (
        <ul className="space-y-2">
          {visible.map((entry) => (
            <li key={`${entry.kind}-${entry.id}`} className="card flex flex-wrap items-center gap-3 p-3.5">
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
                style={{
                  backgroundColor: entry.kind === "mock" ? "var(--primary-soft)" : "var(--surface-2)",
                  color: entry.kind === "mock" ? "var(--primary)" : "var(--fg-soft)",
                }}
              >
                <Icon name={entry.kind === "mock" ? "timer" : "file"} size={16} />
              </span>

              <div className="min-w-0 flex-1">
                <Link href={entry.href} className="truncate text-sm font-semibold hover:underline">
                  {entry.title}
                </Link>
                <p className="truncate text-[11px] muted">
                  {entry.sub} · {formatDateTime(entry.created_at)}
                </p>
              </div>

              <span className="shrink-0 text-xs tabular muted">{entry.detail}</span>
              <span className="shrink-0 text-[11px] muted">{relativeTime(entry.created_at)}</span>

              <div className="flex shrink-0 items-center gap-1">
                <Link href={entry.href} className="btn btn-ghost btn-sm" title="Open">
                  Open <Icon name="chevronRight" size={13} />
                </Link>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  title={`Delete ${entry.kind === "mock" ? "this attempt" : "this paper"}`}
                  aria-label={`Delete ${entry.title}`}
                  onClick={() => {
                    setDeleteError(null);
                    setPending(entry);
                  }}
                >
                  <Icon name="trash" size={14} style={{ color: "var(--danger)" }} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <SectionHeader
        title="How deleting works"
        subtitle="Deleting is permanent and only affects your own history."
      />
      <div className="card p-4 text-[11px] leading-relaxed muted">
        <p>
          Deleting a paper removes it from your account — the questions it was built from stay published for
          everyone. Deleting a mock attempt removes its score, chapter figures and question review. Neither can
          be undone, so open it first if you want to keep the numbers.
        </p>
      </div>

      <ConfirmModal
        open={pending !== null}
        onClose={() => {
          if (deleting) return;
          setPending(null);
          setDeleteError(null);
        }}
        title={pending?.kind === "mock" ? "Delete this attempt?" : "Delete this paper?"}
        description={
          pending?.kind === "mock"
            ? `"${pending.title}" and its report will be removed from your history. This cannot be undone.`
            : `"${pending?.title ?? ""}" will be removed from your history. The questions stay in the bank.`
        }
        confirmLabel={pending?.kind === "mock" ? "Delete attempt" : "Delete paper"}
        tone="danger"
        loading={deleting}
        onConfirm={remove}
      >
        {deleteError ? (
          <p
            className="rounded-lg px-2.5 py-2 text-xs"
            style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
          >
            {deleteError}
          </p>
        ) : null}
      </ConfirmModal>
    </div>
  );
}
