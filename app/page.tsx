import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerUserSafe } from "@/lib/supabase/server";
import { Icon, type IconName } from "@/components/icons";
import { BrandLockup } from "@/components/brand";
import { TOTAL_UNITS } from "@/lib/syllabus";
import { pageMetadata, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from "@/lib/site";
import { ThemeToggle } from "@/components/theme-provider";
import { RedirectIfSignedIn } from "@/components/redirect-if-signed-in";
import { InstallAppButton } from "@/components/pwa-install";

export const metadata: Metadata = pageMetadata({
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  path: "/",
  absoluteTitle: true,
});

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      name: SITE_NAME,
      alternateName: "FuxJEE",
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      inLanguage: "en-IN",
    },
    {
      "@type": "WebApplication",
      name: SITE_NAME,
      url: SITE_URL,
      applicationCategory: "EducationalApplication",
      operatingSystem: "Any",
      browserRequirements: "Requires JavaScript",
      isAccessibleForFree: true,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "INR",
      },
      description: SITE_DESCRIPTION,
      educationalUse: "Practice and mock test preparation for JEE Main",
      audience: {
        "@type": "EducationalAudience",
        educationalRole: "student",
      },
    },
  ],
};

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
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
      />
      <RedirectIfSignedIn />
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 pt-[calc(1rem+env(safe-area-inset-top))] sm:px-5 sm:py-5">
        <BrandLockup size={36} subtitle="JEE Main · Physics · Chemistry · Mathematics" className="min-w-0 flex-1" />
        <div className="flex shrink-0 items-center gap-1.5">
          <InstallAppButton compact />
          <Link href="/analytics" className="btn btn-ghost btn-sm hidden sm:inline-flex">
            Coverage
          </Link>
          <Link href="/login" className="btn btn-secondary btn-sm">
            Sign in
          </Link>
          <ThemeToggle compact />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-5">
        <section className="relative overflow-hidden rounded-3xl border px-5 py-10 sm:px-12 sm:py-20" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
          <div
            className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full blur-3xl"
            style={{ background: "radial-gradient(circle, color-mix(in srgb, var(--primary) 28%, transparent), transparent 65%)" }}
          />
          <span className="badge badge-primary">
            <Icon name="shield" size={12} /> Authentic PYQ pipeline
          </span>
          <h1 className="mt-4 max-w-3xl text-3xl font-black leading-[1.1] tracking-tight sm:text-6xl sm:leading-[1.08]">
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
          <p>JEE Main · Physics, Chemistry, Mathematics</p>
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-4">
            <Link href="/chapters" className="link">
              Syllabus
            </Link>
            <Link href="/generate" className="link">
              Generator
            </Link>
            <Link href="/mock" className="link">
              Sunday Mock
            </Link>
            <Link href="/analytics" className="link">
              Coverage
            </Link>
            <Link href="/credits" className="link font-semibold">
              Credits
            </Link>
            <Link href="/privacy" className="link">
              Privacy
            </Link>
            <Link href="/terms" className="link">
              Terms
            </Link>
          </nav>
        </footer>
      </main>
    </div>
  );
}
