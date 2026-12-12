import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerUserSafe } from "@/lib/supabase/server";
import { Icon, type IconName } from "@/components/icons";
import { TOTAL_UNITS } from "@/lib/syllabus";
import { ThemeToggle } from "@/components/theme-provider";
import { RedirectIfSignedIn } from "@/components/redirect-if-signed-in";

const FEATURES: { icon: IconName; title: string; body: string }[] = [
  {
    icon: "sparkles",
    title: "4 intelligent paper modes",
    body: "Revision (high-yield recurring concepts), Practice (balanced difficulty), Challenge (hard), and Weak Chapter (lowest-accuracy chapters from your mock history).",
  },
  {
    icon: "timer",
    title: "NTA CBT mock interface",
    body: "75 questions · 300 marks · 3 hours with the official 5-colour palette, auto-save, auto-submit and a marking-scheme toggle.",
  },
  {
    icon: "database",
    title: "Only authentic PYQs",
    body: "Every question is transcribed verbatim from an official paper and imported through a validated pipeline. No AI-generated questions, ever. Missing diagrams are flagged, not invented.",
  },
  {
    icon: "chart",
    title: "Frequency analytics",
    body: "Year-wise and session-wise coverage for 2002–2026 plus evidence-backed recurring concept clusters, so you revise what actually repeats.",
  },
  {
    icon: "lock",
    title: "Strict chapter gating",
    body: `All ${TOTAL_UNITS} chapters are listed. A chapter unlocks the moment questions are published — until then it is clearly marked “Not Uploaded Yet”.`,
  },
  {
    icon: "download",
    title: "Print-ready exports",
    body: "Question paper, answer key and detailed solutions as clean A4 PDFs with KaTeX typesetting, original diagrams and page numbers.",
  },
];

export default async function LandingPage() {
  const user = await getServerUserSafe();
  if (user) redirect("/dashboard");

  return (
    <div className="min-h-dvh">
      <RedirectIfSignedIn />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-white shadow-sm">
            <Icon name="layers" size={18} />
          </span>
          <div className="leading-tight">
            <p className="text-sm font-bold">JEE Main PYQ Platform</p>
            <p className="text-[11px] muted">Paper 1 · Physics · Chemistry · Mathematics</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Link href="/analytics" className="btn btn-ghost btn-sm hidden sm:inline-flex">
            Coverage
          </Link>
          <Link href="/login" className="btn btn-secondary btn-sm">
            Sign in
          </Link>
          <ThemeToggle compact />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-20">
        <section className="relative overflow-hidden rounded-3xl border px-7 py-14 sm:px-12 sm:py-20" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <div
            className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full blur-3xl"
            style={{ background: "radial-gradient(circle, color-mix(in srgb, var(--primary) 28%, transparent), transparent 65%)" }}
          />
          <span className="badge badge-primary">
            <Icon name="shield" size={12} /> Authentic PYQ pipeline
          </span>
          <h1 className="mt-4 max-w-3xl text-4xl font-black leading-[1.08] tracking-tight sm:text-6xl">
            Turn 20 years of JEE Main past papers into a{" "}
            <span style={{ color: "var(--primary)" }}>personal exam engine</span>.
          </h1>
          <p className="mt-5 max-w-2xl text-base leading-relaxed soft sm:text-lg">
            Pick your chapters, generate targeted papers from real NTA previous-year questions, then
            rehearse the full 3-hour CBT every Sunday — with chapter-wise diagnostics and evidence of
            what repeats.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/login" className="btn btn-primary btn-lg">
              <Icon name="google" size={17} /> Start with Google
            </Link>
            <Link href="/dashboard" className="btn btn-secondary btn-lg">
              Continue as guest <Icon name="arrowRight" size={16} />
            </Link>
          </div>
          <p className="mt-3 text-xs muted">
            Guest mode keeps progress in this browser. Sign in later and merge it into your account in one click.
          </p>

          <dl className="mt-10 grid grid-cols-2 gap-5 sm:grid-cols-4">
            {[
              { k: TOTAL_UNITS, v: "Chapters, one JSON each" },
              { k: "75 / 300", v: "Q / marks per mock" },
              { k: 3, v: "Printable PDF exports" },
              { k: "2002–2026", v: "PYQ coverage window" },
            ].map((s) => (
              <div key={s.v}>
                <dt className="text-2xl font-bold tabular">{s.k}</dt>
                <dd className="text-xs muted">{s.v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="mt-12">
          <h2 className="text-xl font-bold tracking-tight">Built for serious practice</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="card p-5">
                <span className="grid h-9 w-9 place-items-center rounded-xl" style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}>
                  <Icon name={f.icon} size={17} />
                </span>
                <h3 className="mt-3 font-semibold">{f.title}</h3>
                <p className="mt-1 text-sm leading-relaxed muted">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="card mt-12 grid gap-8 p-7 sm:grid-cols-3 sm:p-9">
          {[
            { n: "01", t: "Choose your chapters", d: `All ${TOTAL_UNITS} chapters are listed with live question counts. Only chapters with uploaded PYQs are selectable.` },
            { n: "02", t: "Generate or attempt", d: "Build a focused paper in any of four modes, or launch the Sunday full-length mock when your syllabus is ready." },
            { n: "03", t: "Diagnose and repeat", d: "Chapter-wise accuracy, strongest/weakest areas and recurring concepts guide the next round." },
          ].map((s) => (
            <div key={s.n}>
              <p className="text-3xl font-black" style={{ color: "var(--primary)" }}>{s.n}</p>
              <h3 className="mt-2 font-semibold">{s.t}</h3>
              <p className="mt-1 text-sm muted">{s.d}</p>
            </div>
          ))}
        </section>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t pt-6 text-xs muted">
          <p>JEE Main Paper 1 · Physics, Chemistry, Mathematics</p>
          <p className="flex flex-wrap items-center gap-4">
            <span>Questions are sourced from official papers. No fabricated content.</span>
            <Link href="/credits" className="link font-semibold">
              Credits
            </Link>
          </p>
        </footer>
      </main>
    </div>
  );
}
