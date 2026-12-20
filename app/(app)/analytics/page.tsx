"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { fetchChapterCounts, fetchConceptClusters, fetchCoverageMeta, type CoverageRow } from "@/lib/data";
import { ALL_CHAPTERS, SUBJECT_ORDER, TOTAL_UNITS } from "@/lib/syllabus";
import type { ChapterCount, ConceptCluster, Subject } from "@/lib/types";
import { chapterKey } from "@/lib/types";
import { Icon } from "@/components/icons";
import { EmptyState, Notice, Progress, SectionHeader, Spinner, Stat, SubjectDot, Tabs } from "@/components/ui";
import { cn } from "@/lib/utils";

const YEARS = Array.from({ length: 2026 - 2002 + 1 }, (_, i) => 2002 + i);

type SubjectFilter = "all" | Subject;

export default function AnalyticsPage() {
  const [meta, setMeta] = useState<CoverageRow[]>([]);
  const [clusters, setClusters] = useState<ConceptCluster[]>([]);
  const [counts, setCounts] = useState<ChapterCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subject, setSubject] = useState<SubjectFilter>("all");
  const [chapterQuery, setChapterQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [m, c, cnt] = await Promise.all([fetchCoverageMeta(), fetchConceptClusters(), fetchChapterCounts()]);
        if (cancelled) return;
        setMeta(m);
        setClusters(c);
        setCounts(cnt);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load analytics.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredMeta = useMemo(
    () => (subject === "all" ? meta : meta.filter((r) => r.subject === subject)),
    [meta, subject],
  );

  const matrix = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of filteredMeta) {
      const key = `${row.year}::${row.session}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    const max = Math.max(1, ...map.values());
    return { map, max };
  }, [filteredMeta]);

  const yearTotals = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of filteredMeta) map.set(row.year, (map.get(row.year) ?? 0) + 1);
    return map;
  }, [filteredMeta]);

  const yearsWithData = useMemo(
    () => new Set(filteredMeta.map((r) => r.year)).size,
    [filteredMeta],
  );

  const filteredClusters = useMemo(() => {
    const base = subject === "all" ? clusters : clusters.filter((c) => c.subject === subject);
    return base.slice(0, 40);
  }, [clusters, subject]);

  const chapterRows = useMemo(() => {
    const byKey = new Map(counts.map((c) => [chapterKey(c.subject, c.chapter), c]));
    return ALL_CHAPTERS.filter((c) => subject === "all" || c.subject === subject)
      .map((c) => ({ ...c, stat: byKey.get(chapterKey(c.subject, c.chapter)) }))
      .filter((c) => !chapterQuery.trim() || c.chapter.toLowerCase().includes(chapterQuery.toLowerCase()));
  }, [counts, subject, chapterQuery]);

  const uploadedChapters = counts.filter((c) => c.total > 0).length;
  const totalQuestions = counts.reduce((a, c) => a + c.total, 0);

  if (loading) {
    return <div className="flex items-center gap-2 py-20 text-sm muted"><Spinner size={16} /> Crunching the question bank…</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Coverage & Frequency Report</h1>
          <p className="mt-1 text-sm muted">
            Evidence from the live question bank — year/session coverage and recurring concept clusters.
          </p>
        </div>
        <Tabs<SubjectFilter>
          tabs={[{ id: "all", label: "All subjects" }, ...SUBJECT_ORDER.map((s) => ({ id: s as SubjectFilter, label: s }))]}
          value={subject}
          onChange={setSubject}
        />
      </div>

      {error && <Notice tone="danger" icon="alert" title="Analytics unavailable">{error}</Notice>}

      {totalQuestions === 0 ? (
        <EmptyState
          icon="database"
          title="The question bank is empty"
          description="Once chapter PYQs are published by the admin, this report fills in automatically with year-wise coverage and recurring concept clusters."
          action={<Link href="/chapters" className="btn btn-secondary btn-sm">View syllabus availability</Link>}
        />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Published PYQs" value={totalQuestions.toLocaleString("en-IN")} hint={`${uploadedChapters} of ${TOTAL_UNITS} chapters`} icon="database" tone="brand" />
            <Stat label="Years covered" value={`${yearsWithData}`} hint="2002 – 2026 window" icon="calendar" />
            <Stat label="Concept clusters" value={clusters.length} hint="Recurring, tagged concepts" icon="layers" />
            <Stat
              label="Most repeated cluster"
              value={clusters[0]?.concept_cluster?.slice(0, 20) ?? "—"}
              hint={clusters[0] ? `${clusters[0].occurrences} questions · ${clusters[0].years_seen} years` : ""}
              icon="trending"
              tone="success"
            />
          </div>

          <section className="card min-w-0 p-5">
            <SectionHeader
              title="Year-wise & session-wise coverage"
              subtitle="Question counts per exam session (2002–2026). Darker cells hold more questions."
            />
            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full min-w-[420px] border-collapse text-xs">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 px-2 py-2 text-left text-[10px] font-bold uppercase tracking-wider muted" style={{ backgroundColor: "var(--surface)" }}>
                      Year
                    </th>
                    <th className="px-2 py-2 text-center text-[10px] font-bold uppercase tracking-wider muted">Session 1</th>
                    <th className="px-2 py-2 text-center text-[10px] font-bold uppercase tracking-wider muted">Session 2</th>
                    <th className="px-2 py-2 text-center text-[10px] font-bold uppercase tracking-wider muted">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {[...YEARS].reverse().map((year) => {
                    const s1 = matrix.map.get(`${year}::Session 1`) ?? 0;
                    const s2 = matrix.map.get(`${year}::Session 2`) ?? 0;
                    const total = yearTotals.get(year) ?? 0;
                    return (
                      <tr key={year}>
                        <td className="sticky left-0 z-10 whitespace-nowrap px-2 py-1 font-semibold tabular" style={{ backgroundColor: "var(--surface)" }}>
                          {year}
                        </td>
                        <MatrixCell value={s1} max={matrix.max} />
                        <MatrixCell value={s2} max={matrix.max} />
                        <td className="px-2 py-1 text-center tabular font-semibold" style={{ color: total ? "var(--fg)" : "var(--muted)" }}>
                          {total || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] muted">
              Empty rows mean that year/session has no published questions yet — a coverage gap, not an
              absence of questions in the actual exam.
            </p>
          </section>

          <section className="card min-w-0 p-5">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <SectionHeader title="Chapter-wise availability" subtitle="Live counts from the questions table" />
              <input
                className="input w-full py-1.5 text-xs sm:max-w-[220px]"
                placeholder="Filter chapters…"
                value={chapterQuery}
                onChange={(e) => setChapterQuery(e.target.value)}
              />
            </div>
            <div className="table-wrap mt-2">
              <table className="table">
                <thead>
                  <tr>
                    <th>Chapter</th>
                    <th>Subject</th>
                    <th className="text-right">Total</th>
                    <th className="text-right">MCQ</th>
                    <th className="text-right">Numerical</th>
                    <th>Years</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {chapterRows.map((row) => (
                    <tr key={chapterKey(row.subject, row.chapter)}>
                      <td className="font-medium">{row.chapter}</td>
                      <td><span className="flex items-center gap-1.5 text-xs"><SubjectDot subject={row.subject} /> {row.subject}</span></td>
                      <td className="text-right tabular">{row.stat?.total || "—"}</td>
                      <td className="text-right tabular">{row.stat?.mcq || "—"}</td>
                      <td className="text-right tabular">{row.stat?.numerical || "—"}</td>
                      <td className="whitespace-nowrap text-xs muted">
                        {row.stat?.first_year
                          ? row.stat.first_year === row.stat.last_year
                            ? row.stat.first_year
                            : `${row.stat.first_year}–${row.stat.last_year}`
                          : "—"}
                      </td>
                      <td>
                        {row.stat?.total ? (
                          <span className="badge badge-success">Available</span>
                        ) : (
                          <span className="badge badge-warn">Not uploaded</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card min-w-0 p-5">
            <SectionHeader
              title="Recurring concept clusters"
              subtitle="Every row is backed by actual questions — years listed are the years those questions appeared."
            />
            {filteredClusters.length === 0 ? (
              <p className="text-sm muted">
                No concept clusters have been tagged yet. Clusters are assigned while a question is being imported.
              </p>
            ) : (
              <div className="space-y-2">
                {filteredClusters.map((c) => (
                  <div
                    key={`${c.subject}-${c.chapter}-${c.concept_cluster}`}
                    className="rounded-xl border px-3 py-2.5"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{c.concept_cluster}</p>
                        <p className="text-[11px] muted">{c.subject} · {c.chapter}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="badge badge-primary">{c.occurrences} Qs</span>
                        <span className="badge">{c.years_seen} years</span>
                      </div>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {c.years.slice(0, 14).map((y) => (
                        <span key={y} className="rounded px-1.5 py-0.5 text-[10px] tabular" style={{ backgroundColor: "var(--surface-3)", color: "var(--fg-soft)" }}>
                          {y}
                        </span>
                      ))}
                      <div className="ml-auto w-24">
                        <Progress value={c.occurrences} max={Math.max(...filteredClusters.map((x) => x.occurrences))} height={4} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function MatrixCell({ value, max }: { value: number; max: number }) {
  const intensity = value ? 0.12 + (value / max) * 0.78 : 0;
  return (
    <td className="px-1.5 py-1 text-center">
      <span
        className={cn("inline-block min-w-[38px] rounded px-1.5 py-1 text-[11px] font-semibold tabular")}
        style={{
          backgroundColor: value ? `color-mix(in srgb, var(--primary) ${Math.round(intensity * 100)}%, transparent)` : "var(--surface-2)",
          color: value ? (intensity > 0.5 ? "var(--primary-fg)" : "var(--fg)") : "var(--muted)",
        }}
      >
        {value || "·"}
      </span>
    </td>
  );
}
