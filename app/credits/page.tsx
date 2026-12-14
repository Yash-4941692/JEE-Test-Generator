import type { Metadata } from "next";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { BrandLockup } from "@/components/brand";

export const metadata: Metadata = {
  title: "Credits",
  description:
    "Who built Fux your JEE, what it is built on, and the terms under which third-party material is used.",
};

function Person({
  name,
  role,
  tone,
  initials,
  lines,
  note,
}: {
  name: string;
  role: string;
  tone: "primary" | "accent";
  initials: string;
  lines: string[];
  note: string;
}) {
  const bg = tone === "primary" ? "var(--primary-soft)" : "var(--surface-2)";
  const fg = tone === "primary" ? "var(--primary)" : "var(--fg-soft)";
  return (
    <article className="card flex flex-col gap-4 p-6">
      <div className="flex items-center gap-3">
        <span
          className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-base font-bold"
          style={{ backgroundColor: bg, color: fg }}
        >
          {initials}
        </span>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: fg }}>
            {role}
          </p>
          <h2 className="text-lg font-bold tracking-tight">{name}</h2>
        </div>
      </div>
      <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
        {lines.map((line) => (
          <li key={line} className="flex items-start gap-1.5">
            <Icon name="check" size={13} className="mt-0.5 shrink-0" style={{ color: "var(--success)" }} />
            <span className="muted">{line}</span>
          </li>
        ))}
      </ul>
      <p className="mt-auto border-t pt-3 text-[11px] leading-relaxed muted" style={{ borderColor: "var(--border)" }}>
        {note}
      </p>
    </article>
  );
}

function Thanks({
  icon,
  name,
  role,
  children,
  href,
  hrefLabel,
}: {
  icon: IconName;
  name: string;
  role: string;
  children: React.ReactNode;
  href: string;
  hrefLabel: string;
}) {
  return (
    <article className="card flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2.5">
        <span
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
          style={{ backgroundColor: "var(--surface-2)", color: "var(--primary)" }}
        >
          <Icon name={icon} size={16} />
        </span>
        <div>
          <h3 className="font-semibold leading-tight">{name}</h3>
          <p className="text-[11px] muted">{role}</p>
        </div>
      </div>
      <div className="text-sm leading-relaxed muted">{children}</div>
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="mt-auto inline-flex items-center gap-1 text-[11px] font-semibold link"
      >
        {hrefLabel} <Icon name="external" size={11} />
      </a>
    </article>
  );
}

export default function CreditsPage() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/">
          <BrandLockup size={36} subtitle="JEE Main · Physics · Chemistry · Mathematics" />
        </Link>
        <nav className="flex items-center gap-2">
          <Link href="/" className="btn btn-ghost btn-sm">
            Home
          </Link>
          <Link href="/dashboard" className="btn btn-secondary btn-sm">
            Open the app <Icon name="arrowRight" size={13} />
          </Link>
        </nav>
      </header>

      <main className="mt-10 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ color: "var(--primary)" }}>
          Colophon
        </p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight sm:text-4xl">Credits</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed muted">
          Who built this, who helped, and exactly what the third-party material in it rests on. Nothing on this page
          is a formality: a study tool that borrows — a diagram, a model, an idea — should say so, plainly and in one
          place.
        </p>

        <section className="mt-8 grid gap-4 sm:grid-cols-2">
          <Person
            name="Yash"
            role="Creator"
            tone="primary"
            initials="Y"
            lines={[
              "Planning & product decisions",
              "Coding — front end and back end",
              "UI & interaction design",
              "Database schema & access rules",
              "Auth, storage, deployment & operations",
              "Question-bank curation & answer-key checks",
            ]}
            note="Every feature request in this project started as a sentence from him. The architecture, the paper generator, the mock engine, the print pipeline and the admin panel are his work and his judgement."
          />
          <Person
            name="Arena Agent"
            role="Co-creator"
            tone="accent"
            initials="A"
            lines={[
              "Coding alongside the creator",
              "UI & component design",
              "Debate, review & debugging",
              "Tests, docs & refactors",
              "Reading the bank back to him honestly",
            ]}
            note="An AI agent working in Arena.ai's Agent Mode. It writes code, argues about design, and is the reason this project has a render-test suite — but the decisions, the taste and the standard are the creator's."
          />
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-bold tracking-tight">With thanks</h2>
          <p className="mt-1 text-sm muted">Four third parties do real work inside this app.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Thanks
              icon="sparkles"
              name="Google Gemini"
              role="AI solutions engine — worked solutions"
              href="https://deepmind.google/models/gemini/"
              hrefLabel="Google Gemini"
            >
              <p>
                Gemini writes step-by-step worked solutions in LaTeX when a student asks &ldquo;how&rdquo; on a
                question, taking the statement, the options and the printed answer key and returning a full derivation.
              </p>
              <p className="mt-2">
                What any model writes is never trusted blindly — a solution is shown only after it is verified against
                the printed answer key. The writing is the model&rsquo;s; the standard it has to clear is the paper&rsquo;s.
              </p>
            </Thanks>
            <Thanks
              icon="sparkles"
              name="Groq"
              role="Fast AI inference — worked solutions"
              href="https://groq.com/"
              hrefLabel="groq.com"
            >
              <p>
                Groq powers high-speed inference for open-weight reasoning models (such as GPT-OSS) under the same
                LaTeX solution contract, writing step-by-step derivations and serving as the lead provider in the
                worked-solutions chain.
              </p>
              <p className="mt-2">
                Just like every other model in the chain, every derivation Groq returns must pass the answer-key and
                KaTeX checks before a student ever sees it.
              </p>
            </Thanks>
            <Thanks
              icon="sparkles"
              name="OpenRouter"
              role="AI model gateway — fallback worked solutions"
              href="https://openrouter.ai/"
              hrefLabel="openrouter.ai"
            >
              <p>
                OpenRouter provides unified gateway access to curated free models when primary providers hit rate
                limits or daily quotas, keeping the &ldquo;how&rdquo; button working without locking the app to a
                single vendor.
              </p>
              <p className="mt-2">
                Every response routed through OpenRouter follows the same schema, LaTeX quality gate, and printed
                answer-key verification as the rest of the chain.
              </p>
            </Thanks>
            <Thanks
              icon="image"
              name="Examside"
              role="Source of some missing question diagrams"
              href="https://www.examside.com/"
              hrefLabel="examside.com"
            >
              <p>
                A few questions arrived from their source PDFs with the figure lost — the print shows a diagram, the
                text layer has none. For those, the missing figure was taken from Examside&rsquo;s question pages
                rather than redrawn or invented.
              </p>
              <p className="mt-2">
                They are used for <strong>educational, non-commercial purposes under fair use</strong>, with
                attribution here. Rights in those images remain with Examside and the original paper setters.
              </p>
            </Thanks>
          </div>
        </section>

        <section className="mt-10 grid gap-4 sm:grid-cols-2">
          <div className="card p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Icon name="book" size={15} /> Where the questions come from
            </h2>
            <p className="mt-2 text-sm leading-relaxed muted">
              Statements, options and answer keys come from official JEE Main papers. The platform does not invent
              questions, does not draw figures that were never printed, and does not let an AI answer stand in for
              the official key.
            </p>
          </div>
          <div className="card p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Icon name="shield" size={15} /> Corrections and takedowns
            </h2>
            <p className="mt-2 text-sm leading-relaxed muted">
              If you hold rights to material used here and want it removed or re-attributed, say so through the
              feedback form and it will be removed or replaced — no argument, no delay. The same form is the fastest
              way to report a wrong answer key or a broken statement.
            </p>
            <Link href="/feedback" className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold link">
              Send a correction <Icon name="arrowRight" size={11} />
            </Link>
          </div>
        </section>

        <section className="mt-8 rounded-xl border px-4 py-3 text-[11px] leading-relaxed muted" style={{ borderColor: "var(--border)" }}>
          <p>
            <strong style={{ color: "var(--fg)" }}>Not affiliated.</strong> This is an independent study tool built by
            one student. It is not affiliated with, endorsed by, or connected to the National Testing Agency, JEE
            Main, Examside, Google, Groq, OpenRouter, or Arena.ai. All names and marks belong to their owners and are
            used only to describe what a thing is.
          </p>
        </section>
      </main>

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t pt-5 text-xs muted" style={{ borderColor: "var(--border)" }}>
        <p>Fux your JEE · JEE Main · Physics, Chemistry, Mathematics</p>
        <nav className="flex items-center gap-4">
          <Link href="/" className="link">Home</Link>
          <Link href="/feedback" className="link">Feedback</Link>
          <Link href="/dashboard" className="link">Dashboard</Link>
        </nav>
      </footer>
    </div>
  );
}
