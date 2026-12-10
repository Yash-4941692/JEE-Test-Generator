"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { fetchChapterCounts } from "@/lib/data";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ALL_CHAPTERS } from "@/lib/syllabus";
import { Icon } from "@/components/icons";
import { Notice, SectionHeader, Spinner, Stat, Tabs } from "@/components/ui";
import { ExtractWorkspace } from "@/components/admin/extract-workspace";
import { ManageQuestions } from "@/components/admin/manage-questions";

type Tab = "extract" | "manage";

export default function AdminPage() {
  const { user, profile, isAdmin, loading, claimAdmin, refreshProfile } = useAuth();
  const [tab, setTab] = useState<Tab>("extract");
  const [health, setHealth] = useState<{ geminiConfigured: boolean; model: string; unreachable?: boolean } | null>(null);
  const [stats, setStats] = useState<{ total: number; chapters: number } | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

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
    (async () => {
      try {
        const sb = supabaseBrowser();
        const { data } = await sb.auth.getSession();
        const token = data.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/admin/health", { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) {
          setHealth(await res.json());
        } else {
          setHealth({ geminiConfigured: false, model: "unreachable", unreachable: true });
        }
      } catch {
        setHealth({ geminiConfigured: false, model: "unreachable", unreachable: true });
      }
    })();
  }, [isAdmin, refreshStats]);

  async function handleClaim() {
    setClaimError(null);
    setClaiming(true);
    try {
      await claimAdmin();
      await refreshProfile();
    } catch (e) {
      setClaimError(e instanceof Error ? e.message : "Could not claim admin access.");
    } finally {
      setClaiming(false);
    }
  }

  if (loading) {
    return <div className="flex items-center gap-2 py-20 text-sm muted"><Spinner size={16} /> Checking admin access…</div>;
  }

  if (!user) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl" style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}>
          <Icon name="lock" size={22} />
        </span>
        <h1 className="mt-3 text-xl font-bold">Admin sign-in required</h1>
        <p className="mt-1.5 text-sm muted">
          The admin panel manages the authentic question bank. Sign in with the account that holds admin
          privileges.
        </p>
        <Link href="/login?next=/admin" className="btn btn-primary mt-4">
          <Icon name="user" size={15} /> Sign in
        </Link>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <div className="card p-8 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl" style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}>
            <Icon name="shield" size={22} />
          </span>
          <h1 className="mt-3 text-xl font-bold">You are not an administrator</h1>
          <p className="mt-1.5 text-sm muted">
            Signed in as <strong>{profile?.email ?? user.email}</strong>. Admin tools (PDF extraction,
            publishing, uploads) are restricted by Row-Level Security.
          </p>

          <div className="mt-4 rounded-xl border px-4 py-3 text-left text-xs" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}>
            <p className="font-semibold">First-time setup</p>
            <p className="mt-1 muted">
              If no administrator exists yet, you can claim the role once. Afterwards, ask an existing admin
              to grant access.
            </p>
          </div>

          {claimError && <div className="mt-3"><Notice tone="danger" icon="alert">{claimError}</Notice></div>}

          <button className="btn btn-primary mt-4" onClick={handleClaim} disabled={claiming}>
            {claiming ? <Spinner size={14} /> : <Icon name="shield" size={15} />}
            Claim admin access
          </button>
        </div>

        <div className="card p-5">
          <SectionHeader title="Have the SQL editor open?" subtitle="Run this once to grant admin rights to your account" />
          <pre className="overflow-x-auto rounded-lg p-3 text-[11px]" style={{ backgroundColor: "var(--surface-3)" }}>
{`update public.user_profiles
   set is_admin = true
 where email = '${profile?.email ?? user.email ?? "you@example.com"}';`}
          </pre>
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
            Extract authentic PYQs from chapter PDFs, attach original diagrams and publish to the shared
            question bank.
          </p>
        </div>
        <Tabs<Tab>
          tabs={[
            { id: "extract", label: "Upload & Extract", icon: "upload" },
            { id: "manage", label: "Manage Questions", icon: "database" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Published PYQs" value={stats ? stats.total.toLocaleString("en-IN") : "—"} hint="Visible to all students" icon="database" tone="brand" />
        <Stat label="Chapters unlocked" value={stats ? `${stats.chapters} / ${ALL_CHAPTERS.length}` : "—"} hint="Chapters with at least one PYQ" icon="book" />
        <Stat
          label="Gemini extraction"
          value={health ? (health.geminiConfigured ? "Ready" : health.unreachable ? "Server offline" : "Key missing") : "…"}
          hint={health ? (health.unreachable ? "Server cannot reach Supabase/Gemini" : `Model ${health.model}`) : "Checking server configuration"}
          icon="sparkles"
          tone={health?.geminiConfigured ? "success" : "warn"}
        />
      </div>

      {health && health.unreachable && (
        <Notice tone="warn" icon="alert" title="Server-side extraction is unavailable in this environment">
          The app server cannot reach Supabase/Gemini from here. Deploy to a host with outbound network
          access (Vercel, Railway, your laptop) to use PDF extraction. Manual add, editing and bulk JSON
          import still work — they run through your browser session.
        </Notice>
      )}
      {health && !health.unreachable && !health.geminiConfigured && (
        <Notice tone="warn" icon="alert" title="GEMINI_API_KEY is not configured">
          Add <code>GEMINI_API_KEY=…</code> to <code>.env.local</code> (server-side only) and restart the
          server. Until then, PDF extraction will return a configuration error — manual entry and bulk JSON
          import still work.
        </Notice>
      )}

      {tab === "extract" ? (
        <ExtractWorkspace onPublished={refreshStats} />
      ) : (
        <ManageQuestions onChanged={refreshStats} />
      )}

      <div className="card p-4 text-[11px] leading-relaxed muted">
        <p className="font-semibold" style={{ color: "var(--fg)" }}>Authenticity policy</p>
        <p className="mt-1">
          Never publish a question that is not printed in an official paper. Missing figures are flagged as
          <code> missing_original</code> and are never replaced with AI-drawn illustrations. Extraction is
          performed server-side; <code>GEMINI_API_KEY</code> is never exposed to the browser.
        </p>
      </div>
    </div>
  );
}
