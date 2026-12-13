"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { issueLabel, type TextIssue } from "@/lib/text-quality";
import { Icon } from "@/components/icons";
import { Notice, SectionHeader, Spinner } from "@/components/ui";
import { supabaseBrowser } from "@/lib/supabase/client";

interface AuditItem {
  id: string;
  subject: string;
  chapter: string;
  year: number | null;
  excerpt: string;
  stripped: string;
  issues: TextIssue[];
}

interface AuditPayload {
  scannedAt: string;
  total: number;
  readable: number;
  flagged: number;
  chapters: { subject: string; chapter: string; total: number; flagged: number }[];
  items: AuditItem[];
  truncated: boolean;
}

/**
 * What the PDFs did to the text, counted.
 *
 * This list is not advisory: every question here is excluded from the pool a
 * paper is drawn from, so the numbers are the same numbers the generator sees.
 * The fix is to edit the statement — the banner example shows what the text
 * looks like with the header taken off, which is right for most of them; the
 * rest have words missing that only a re-import can restore.
 */
export function TextQualityCard() {
  const [data, setData] = useState<AuditPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      // The audit shows statement excerpts, so it is an admin route now.
      const token = (await supabaseBrowser().auth.getSession()).data.session?.access_token;
      const response = await fetch(`/api/questions/audit${refresh ? "?refresh=1" : ""}`, {
        cache: "no-store",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const payload = (await response.json()) as AuditPayload & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not scan the bank.");
      setData(payload);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not scan the bank.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Importing questions is a different component; when it says the bank changed,
  // this list is already out of date.
  useEffect(() => {
    const onChanged = () => void load(true);
    window.addEventListener("questions:changed", onChanged);
    return () => window.removeEventListener("questions:changed", onChanged);
  }, [load]);

  const items = useMemo(() => {
    if (!data) return [];
    const term = query.trim().toLowerCase();
    if (!term) return data.items;
    return data.items.filter(
      (item) =>
        item.id.toLowerCase().includes(term) ||
        item.chapter.toLowerCase().includes(term) ||
        item.excerpt.toLowerCase().includes(term),
    );
  }, [data, query]);

  const percent = data && data.total ? Math.round((data.flagged / data.total) * 100) : 0;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <SectionHeader
          title={
            <span className="flex items-center gap-2">
              <Icon name="clipboard" size={16} /> Text quality
              {data && data.flagged > 0 && <span className="badge badge-danger tabular">{data.flagged} blocked</span>}
            </span>
          }
          subtitle="Statements the PDF extraction damaged. These never enter a paper — the pool the generator draws from is checked against the same rules."
        />
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load(true)} disabled={loading}>
          {loading ? <Spinner size={13} /> : <Icon name="refresh" size={13} />} Rescan
        </button>
      </div>

      {error && (
        <Notice tone="danger" icon="alert" title="Could not scan the bank">
          {error}
        </Notice>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 py-8 text-sm muted">
          <Spinner size={15} /> Reading all statements…
        </div>
      ) : data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide muted">Readable</p>
              <p className="mt-1 text-2xl font-bold tabular">{data.readable.toLocaleString("en-IN")}</p>
              <p className="text-[11px] muted">of {data.total.toLocaleString("en-IN")} in the bank</p>
            </div>
            <div className="card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide muted">Blocked</p>
              <p
                className="mt-1 text-2xl font-bold tabular"
                style={{ color: data.flagged ? "var(--danger)" : "var(--success)" }}
              >
                {data.flagged.toLocaleString("en-IN")}
              </p>
              <p className="text-[11px] muted">{percent}% of the bank · cannot reach a paper</p>
            </div>
            <div className="card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide muted">Chapters affected</p>
              <p className="mt-1 text-2xl font-bold tabular">{data.chapters.length}</p>
              <p className="text-[11px] muted">the damage is concentrated, not spread</p>
            </div>
          </div>

          {data.chapters.length > 0 && (
            <div className="card p-3">
              <div className="flex flex-wrap gap-1.5">
                {data.chapters.map((chapter) => (
                  <button
                    key={`${chapter.subject}-${chapter.chapter}`}
                    type="button"
                    className="badge"
                    onClick={() => setQuery(chapter.chapter)}
                    title={`Show only ${chapter.chapter}`}
                  >
                    {chapter.chapter}
                    <span className="ml-1 tabular" style={{ color: "var(--danger)" }}>
                      {chapter.flagged}/{chapter.total}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] muted">
            <Icon name="refresh" size={11} />
            Scanned {new Date(data.scannedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} · the list is
            recalculated on every scan, so press Rescan after an import rather than trusting an old list.
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1">
              <Icon name="search" size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60" />
              <input
                className="input pl-8"
                placeholder="Filter by id, chapter or wording…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {query && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQuery("")}>
                Clear
              </button>
            )}
            <span className="text-[11px] muted tabular">
              showing {items.length} of {data.flagged}
              {data.truncated ? " (first 400 listed)" : ""}
            </span>
          </div>

          {items.length === 0 ? (
            <p className="text-sm muted">Nothing matches that filter.</p>
          ) : (
            <ul className="space-y-2">
              {items.map((item) => {
                const open = openId === item.id;
                return (
                  <li key={item.id} className="card p-3">
                    <button
                      type="button"
                      className="flex w-full flex-wrap items-center gap-2 text-left"
                      onClick={() => setOpenId(open ? null : item.id)}
                      aria-expanded={open}
                    >
                      <span className="badge tabular">{item.id}</span>
                      <span className="text-[11px] muted">
                        {item.subject} · {item.chapter}
                        {item.year ? ` · ${item.year}` : ""}
                      </span>
                      <span className="ml-auto flex items-center gap-1 text-[11px]" style={{ color: "var(--danger)" }}>
                        {item.issues.map((issue) => issueLabel(issue.code)).join(" · ")}
                        <Icon name={open ? "chevronDown" : "chevronRight"} size={13} />
                      </span>
                    </button>
                    <p className={`mt-2 text-xs leading-relaxed ${open ? "" : "line-clamp-2"} muted`}>{item.excerpt}</p>
                    {open && (
                      <div className="mt-2 space-y-2 border-t pt-2" style={{ borderColor: "var(--border)" }}>
                        <ul className="space-y-1 text-[11px]">
                          {item.issues.map((issue) => (
                            <li key={issue.code}>
                              <span className="font-semibold">{issueLabel(issue.code)}</span>
                              <span className="muted"> — {issue.detail}</span>
                            </li>
                          ))}
                        </ul>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void navigator.clipboard?.writeText(item.id)}
                        >
                          <Icon name="clipboard" size={12} /> Copy id — search it in the bank below
                        </button>
                        {item.stripped !== item.excerpt && (
                          <div className="rounded-lg p-2" style={{ backgroundColor: "var(--surface-2)" }}>
                            <p className="text-[10px] font-semibold uppercase tracking-wide muted">Without the banner</p>
                            <p className="mt-0.5 text-[11px] leading-relaxed">{item.stripped}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <p className="text-[11px] leading-relaxed muted">
            How to fix: open the question in the bank below, correct the statement against the original paper and
            save. A question leaves this list the moment its text passes — nothing is flagged by hand. Questions that
            still carry the exam banner are the easy ones; ones with words the extraction lost need the sentence
            rewritten.
          </p>
        </>
      ) : null}
    </section>
  );
}
