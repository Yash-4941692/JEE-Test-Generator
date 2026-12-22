"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { fetchChapterCounts } from "@/lib/data";
import { fetchSolutionHealth, type SolutionStorageHealth } from "@/lib/api-client";
import { ALL_CHAPTERS } from "@/lib/syllabus";
import { Icon } from "@/components/icons";
import { Notice, Spinner, Stat } from "@/components/ui";
import { FeedbackInbox } from "@/components/admin/feedback-inbox";
import { TextQualityCard } from "@/components/admin/text-quality";
import { ManageQuestions } from "@/components/admin/manage-questions";
import { QuestionPreviewCard } from "@/components/admin/question-preview";
import { SolutionPipeline } from "@/components/admin/solution-pipeline";
import { AiProvidersCard } from "@/components/admin/ai-providers";
import { WrittenSolutions } from "@/components/admin/written-solutions";

export default function AdminPage() {
  const { user, profile, isAdmin, loading, signOut } = useAuth();
  const [stats, setStats] = useState<{ total: number; chapters: number } | null>(null);
  const [health, setHealth] = useState<SolutionStorageHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const refreshStats = useCallback(async () => {
    try {
      const counts = await fetchChapterCounts();
      setStats({
        total: counts.reduce((a, c) => a + c.total, 0),
        chapters: counts.filter((c) => c.total > 0).length,
      });
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void refreshStats();
    let cancelled = false;
    fetchSolutionHealth()
      .then((h) => {
        if (!cancelled) setHealth(h);
      })
      .catch((e: unknown) => {
        if (!cancelled) setHealthError(e instanceof Error ? e.message : "Could not check solution storage.");
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, refreshStats]);

  if (loading) {
    return <div className="flex items-center gap-2 py-20 text-sm muted"><Spinner size={16} /> Checking admin access…</div>;
  }

  if (!user) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl" style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}>
          <Icon name="lock" size={22} />
        </span>
        <h1 className="mt-3 text-xl font-bold">Sign in to continue</h1>
        <p className="mt-1.5 text-sm muted">This area is restricted to the site administrator.</p>
        <Link href="/login?next=/admin" className="btn btn-primary mt-4">
          <Icon name="user" size={15} /> Sign in
        </Link>
      </div>
    );
  }

  if (!isAdmin) {
    // Deliberately unhelpful. A signed-in non-admin is told that the area is
    // restricted and nothing else: no claim button, no SQL to copy, no hint at
    // how the role is granted. Privileges are set in the database by the owner;
    // a page that explains the path is a page that invites people to walk it.
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <span
          className="mx-auto grid h-12 w-12 place-items-center rounded-2xl"
          style={{ backgroundColor: "var(--surface-3)", color: "var(--fg-soft)" }}
        >
          <Icon name="lock" size={22} />
        </span>
        <h1 className="mt-3 text-xl font-bold">This area is restricted</h1>
        <p className="mt-1.5 text-sm muted">
          Signed in as <strong>{profile?.email ?? user.email}</strong>. This account does not have access to the
          admin panel.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Link href="/dashboard" className="btn btn-primary">
            <Icon name="dashboard" size={15} /> Back to the dashboard
          </Link>
          <button className="btn" onClick={() => void signOut()}>
            <Icon name="user" size={15} /> Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            Admin Panel
            <span className="badge badge-primary">administrator</span>
          </h1>
          <p className="mt-1 text-sm muted">
            Questions enter the shared bank two ways only: a validated Bulk JSON file, or manual entry. Both
            paths require an official NTA chapter and the printed answer key.
          </p>
        </div>
        <span className="badge badge-primary">
          <Icon name="shield" size={11} /> Bulk JSON · Manual entry
        </span>
      </div>

      <FeedbackInbox />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Published PYQs" value={stats ? stats.total.toLocaleString("en-IN") : "—"} hint="Visible to all students" icon="database" tone="brand" />
        <Stat label="Chapters unlocked" value={stats ? `${stats.chapters} / ${ALL_CHAPTERS.length}` : "—"} hint="Chapters with at least one PYQ" icon="book" />
        <Stat label="Import routes" value="2" hint="Bulk JSON · manual entry" icon="upload" tone="success" />
      </div>

      <SolutionStorageCard health={health} error={healthError} />

      <SolutionPipeline />

      <QuestionPreviewCard />

      {/* What the pipeline actually wrote, readable, newest first, with the
          model that wrote each one — the owner's view of the new providers. */}
      <WrittenSolutions />

      <AiProvidersCard />

      <TextQualityCard />

      <ManageQuestions onChanged={refreshStats} />

      <div className="card p-4 text-[11px] leading-relaxed muted">
        <p className="font-semibold" style={{ color: "var(--fg)" }}>Authenticity policy</p>
        <p className="mt-1">
          Never publish a question that is not printed in an official paper. Missing figures are flagged as
          <code> missing_original</code> and are never replaced with AI-drawn illustrations. AI is used only on
          the student side, to write worked solutions on request — each one is verified against the printed
          answer key before a student can read it.
        </p>
      </div>
    </div>
  );
}

/**
 * One honest line about persistence: a written solution is only worth reading
 * twice if the second reader gets the same text. The probe behind this card asks
 * the database whether the server's token is the one it accepts.
 */
function SolutionStorageCard({ health, error }: { health: SolutionStorageHealth | null; error: string | null }) {
  const tone =
    health?.storage === "verified"
      ? { color: "var(--success)", icon: "check" as const, title: "Solution storage verified" }
      : health?.storage === "no_sample"
        ? { color: "var(--fg-soft)", icon: "info" as const, title: "Not tested yet" }
        : health
          ? { color: "var(--danger)", icon: "alert" as const, title: "Solution storage is not working" }
          : { color: "var(--fg-soft)", icon: "info" as const, title: "Checking solution storage…" };

  const body =
    health?.storage === "verified"
      ? "A worked solution is saved the moment it is written, so closing and reopening the question shows the same text instead of writing a new one."
      : health?.storage === "token_mismatch"
        ? "SOLUTION_TOKEN_SECRET does not match public.app_config.solution_token, so written solutions are never kept and every reader gets a new one. Set the Vercel variable to the value stored in the database, then redeploy."
        : health?.storage === "no_secret"
          ? "SOLUTION_TOKEN_SECRET is not set on the server, so written solutions are not kept between visits."
          : health?.storage === "no_sample"
            ? "No stored solution to test with yet. Open any question's worked solution once, then reload this page."
            : health?.storage === "unknown"
              ? "The check itself failed. The site keeps working; solutions may not be saved between visits."
              : "Checking whether written solutions are kept…";

  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: tone.color }}>
          <Icon name={tone.icon} size={14} /> {tone.title}
        </p>
        {health ? (
          <span className="flex flex-wrap items-center gap-1.5 text-[10px] muted">
            <span className="badge">{health.counts.official} official</span>
            <span className="badge">{health.counts.confirmed} confirmed by students</span>
            <span className="badge">{health.counts.unconfirmed} saved, awaiting a vote</span>
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed muted">{body}</p>
      {error ? <p className="mt-1 text-[11px]" style={{ color: "var(--danger)" }}>{error}</p> : null}
    </div>
  );
}
