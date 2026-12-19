"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { guestStore } from "@/lib/local-store";
import { mergeGuestDataIntoCloud } from "@/lib/store";
import { displayName, initials } from "@/lib/user-name";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "./icons";
import { BrandLockup } from "./brand";
import { ThemeToggle } from "./theme-provider";
import { InstallAppButton } from "./pwa-install";
import { Modal, Notice, Spinner } from "./ui";
import { SolutionPipelineDriver } from "./solution-pipeline-driver";
import { OWNER_CLASS } from "./watermark";
import { isOwner } from "@/lib/owner";

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  adminOnly?: boolean;
  short: string;
}

const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard", short: "Home" },
  { href: "/chapters", label: "Syllabus & Chapters", icon: "book", short: "Chapters" },
  { href: "/generate", label: "Paper Generator", icon: "file", short: "Generate" },
  { href: "/mock", label: "Sunday Mock", icon: "timer", short: "Mock" },
  { href: "/performance", label: "Performance", icon: "chart", short: "Stats" },
  { href: "/activity", label: "Activity", icon: "clipboard", short: "Activity" },
  { href: "/feedback", label: "Feedback", icon: "mail", short: "Feedback" },
  { href: "/analytics", label: "Coverage & Frequency", icon: "database", short: "Coverage" },
  { href: "/admin", label: "Admin Panel", icon: "shield", short: "Admin", adminOnly: true },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, profile, loading, isAdmin, signOut, refreshProfile, updateProfile } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeResult, setMergeResult] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  const me = displayName(user, profile);

  // The owner never sees the watermark on their own site — not on the paper,
  // not in the mock, not on a printed sheet.
  useEffect(() => {
    document.documentElement.classList.toggle(OWNER_CLASS, isOwner(user?.email, isAdmin));
  }, [user?.email, isAdmin]);

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    const clean = nameDraft.trim().replace(/\s+/g, " ");
    if (clean.length < 1) {
      setNameError("Enter a name.");
      return;
    }
    setSavingName(true);
    setNameError(null);
    try {
      await updateProfile({ display_name: clean.slice(0, 40) });
      setEditingName(false);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : "Could not save your name.");
    } finally {
      setSavingName(false);
    }
  }

  const nav = useMemo(() => NAV.filter((n) => !n.adminOnly || isAdmin), [isAdmin]);

  // Close drawers on navigation.
  useEffect(() => {
    setMobileOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  // Offer a one-time merge of local guest data after signing in.
  useEffect(() => {
    if (!user || loading) return;
    const promptKey = `jeepg.merge_prompted_${user.id}`;
    try {
      if (localStorage.getItem(promptKey)) return;
    } catch {
      return;
    }
    if (guestStore.hasGuestData()) setMergeOpen(true);
    else {
      try {
        localStorage.setItem(promptKey, "1");
      } catch {
        /* ignore */
      }
    }
  }, [user, loading]);

  async function handleMerge() {
    setMerging(true);
    try {
      const res = await mergeGuestDataIntoCloud();
      await refreshProfile();
      setMergeResult(
        `Merged ${res.chapters} chapters, ${res.attempts} mock attempts, ${res.papers} papers${res.activeMock ? " and your in-progress mock" : ""}.`,
      );
      router.refresh();
    } catch (e) {
      setMergeResult(e instanceof Error ? e.message : "Merge failed.");
    } finally {
      setMerging(false);
      if (user) {
        try {
          localStorage.setItem(`jeepg.merge_prompted_${user.id}`, "1");
        } catch {
          /* ignore */
        }
      }
    }
  }

  function dismissMerge() {
    setMergeOpen(false);
    setMergeResult(null);
    if (user) {
      try {
        localStorage.setItem(`jeepg.merge_prompted_${user.id}`, "1");
      } catch {
        /* ignore */
      }
    }
  }

  async function handleSignOut() {
    await signOut();
    router.push("/");
    router.refresh();
  }

  const pageTitle =
    nav.find((n) => pathname === n.href || pathname.startsWith(n.href + "/"))?.label ??
    (pathname.startsWith("/admin") ? "Admin Panel" : "Workspace");

  const sidebar = (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))] scrollbar-thin lg:pt-4">
      <Link href="/dashboard" className="px-1.5 py-1">
        <BrandLockup size={36} subtitle="JEE Main · PCM" />
      </Link>

      <nav className="flex flex-1 flex-col gap-1">
        {nav.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="nav-link"
            data-active={pathname === item.href || pathname.startsWith(item.href + "/")}
          >
            <Icon name={item.icon} size={17} />
            {item.label}
          </Link>
        ))}
        {isAdmin && (
          <Link href="/admin" className="nav-link mt-1" data-active={pathname.startsWith("/admin")}>
            <Icon name="settings" size={17} />
            Admin Panel
            <span className="badge badge-primary ml-auto">admin</span>
          </Link>
        )}
      </nav>

      <InstallAppButton />

      <div className="rounded-xl border px-3 py-2.5 text-xs" style={{ borderColor: "var(--border)" }}>
        {profile ? (
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-full" style={{ backgroundColor: "var(--success-soft)", color: "var(--success)" }}>
              <Icon name="cloud" size={14} />
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold">{profile.email ?? "Signed in"}</p>
              <p className="muted">Cloud sync active</p>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-full" style={{ backgroundColor: "var(--warn-soft)", color: "var(--warn)" }}>
              <Icon name="user" size={14} />
            </span>
            <div className="min-w-0">
              <p className="font-semibold">Guest mode</p>
              <Link href="/login" className="link">Sign in to sync</Link>
            </div>
          </div>
        )}
      </div>

      <Link href="/credits" className="flex items-center gap-1.5 px-1.5 text-[11px] muted hover:underline">
        <Icon name="info" size={12} /> Credits
      </Link>
    </div>
  );

  if (loading) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <div className="flex items-center gap-2 text-sm muted">
          <Spinner size={16} /> Loading your workspace…
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh">
      {/* Desktop sidebar */}
      <aside
        className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r lg:block"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
          <aside
            className="absolute inset-y-0 left-0 w-72 max-w-[85vw] overscroll-contain border-r shadow-2xl"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            {sidebar}
          </aside>
        </div>
      )}

      <div className="min-w-0 overflow-x-clip lg:pl-64">
        <header
          className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-2 border-b px-3 pt-[env(safe-area-inset-top)] backdrop-blur-md sm:gap-3 sm:px-6"
          style={{ backgroundColor: "color-mix(in srgb, var(--bg) 82%, transparent)", borderColor: "var(--border)" }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <button className="btn btn-ghost btn-sm -ml-1 p-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
              <Icon name="grid" size={18} />
            </button>
            <span className="truncate text-sm font-semibold">{pageTitle}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <InstallAppButton compact className="btn btn-secondary btn-sm hidden sm:inline-flex" />
            {!user && (
              <Link href="/login" className="btn btn-primary btn-sm">
                <Icon name="cloud" size={14} /> Sync
              </Link>
            )}
            <ThemeToggle compact />
            {profile ? (
              <div className="relative">
                <button
                  onClick={() => setMenuOpen((v) => !v)}
                  className="flex items-center gap-2 rounded-full border py-1 pl-1 pr-2.5 text-xs font-medium"
                  style={{ borderColor: "var(--border)" }}
                >
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-brand-600 text-[10px] font-bold text-white">
                    {initials(user, profile)}
                  </span>
                  <span className="hidden max-w-[140px] truncate sm:block">{me}</span>
                  <Icon name="chevronDown" size={13} />
                </button>
                {menuOpen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                    <div
                      className="absolute right-0 z-20 mt-2 w-56 animate-fade-in overflow-hidden rounded-xl border shadow-xl"
                      style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                    >
                      <div className="border-b px-3 py-2.5" style={{ borderColor: "var(--border)" }}>
                        <p className="truncate text-sm font-semibold">{me}</p>
                        <p className="truncate text-xs muted">{profile.email}</p>
                        <p className="mt-0.5 text-[11px] muted">{isAdmin ? "Administrator" : "Student account"}</p>
                      </div>
                      {editingName ? (
                        <form onSubmit={saveName} className="border-b px-3 py-2.5" style={{ borderColor: "var(--border)" }}>
                          <label htmlFor="display-name" className="text-[11px] font-semibold">
                            What should we call you?
                          </label>
                          <input
                            id="display-name"
                            className="input mt-1 h-8 text-sm"
                            value={nameDraft}
                            onChange={(e) => setNameDraft(e.target.value)}
                            maxLength={40}
                            placeholder="e.g. Yash"
                            autoFocus
                          />
                          {nameError && (
                            <p className="mt-1 text-[11px]" style={{ color: "var(--danger)" }}>
                              {nameError}
                            </p>
                          )}
                          <div className="mt-2 flex gap-2">
                            <button type="submit" className="btn btn-primary btn-sm flex-1" disabled={savingName}>
                              {savingName ? <Spinner size={12} /> : <Icon name="check" size={13} />} Save
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => {
                                setEditingName(false);
                                setNameError(null);
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[var(--surface-3)]"
                          onClick={() => {
                            setNameDraft(me);
                            setNameError(null);
                            setEditingName(true);
                          }}
                        >
                          <Icon name="edit" size={15} /> Edit my name
                        </button>
                      )}
                      <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[var(--surface-3)]" onClick={handleSignOut}>
                        <Icon name="logout" size={15} /> Sign out
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <Link href="/login" className="btn btn-ghost btn-sm">
                <Icon name="user" size={15} /> Sign in
              </Link>
            )}
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-7xl px-3.5 py-5 sm:px-6 sm:py-8">{children}</main>

        {/* Invisible: drains the solution backlog while the admin uses the site. */}
        <SolutionPipelineDriver />

        {/* Mobile bottom nav */}
        <nav
          className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t px-1 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] lg:hidden"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          {nav.slice(0, 5).map((item) => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn("flex min-h-[44px] min-w-0 flex-1 touch-manipulation flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1 text-[10px] font-medium")}
                style={{ color: active ? "var(--primary)" : "var(--muted)" }}
              >
                <Icon name={item.icon} size={18} />
                <span className="max-w-full truncate">{item.short}</span>
              </Link>
            );
          })}
        </nav>
        <div className="h-[calc(5.25rem+env(safe-area-inset-bottom))] lg:hidden" />
      </div>

      <Modal
        open={mergeOpen}
        onClose={dismissMerge}
        title="Bring your guest progress with you?"
        description="We found study data saved in this browser. You can copy it into your account now."
        footer={
          mergeResult ? (
            <button className="btn btn-primary" onClick={dismissMerge}>Done</button>
          ) : (
            <>
              <button className="btn btn-secondary" onClick={dismissMerge}>Keep in browser</button>
              <button className="btn btn-primary" onClick={handleMerge} disabled={merging}>
                {merging && <Spinner size={14} />} Merge into my account
              </button>
            </>
          )
        }
      >
        {mergeResult ? (
          <Notice tone="success" icon="check">{mergeResult}</Notice>
        ) : (
          <ul className="space-y-2 text-sm">
            <li className="flex justify-between"><span className="muted">Selected chapters</span><span className="font-semibold">{guestStore.getChapters().length}</span></li>
            <li className="flex justify-between"><span className="muted">Mock attempts</span><span className="font-semibold">{guestStore.getAttempts().length}</span></li>
            <li className="flex justify-between"><span className="muted">Generated papers</span><span className="font-semibold">{guestStore.getPapers().length}</span></li>
            <li className="flex justify-between"><span className="muted">In-progress mock</span><span className="font-semibold">{guestStore.getActiveMock() ? "Yes" : "No"}</span></li>
          </ul>
        )}
      </Modal>
    </div>
  );
}
