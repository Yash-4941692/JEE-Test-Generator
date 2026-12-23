import type { Metadata } from "next";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { BrandLockup } from "@/components/brand";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Credits",
  description:
    "Who built Fux your JEE, what it is built on, and the terms under which third-party material is used.",
  path: "/credits",
});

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

function StackItem({
  icon,
  name,
  role,
  detail,
}: {
  icon: IconName;
  name: string;
  role: string;
  detail: string;
}) {
  return (
    <div className="card flex items-start gap-3 p-4">
      <span
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg"
        style={{ backgroundColor: "var(--surface-2)", color: "var(--primary)" }}
      >
        <Icon name={icon} size={15} />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold leading-tight">{name}</p>
        <p className="text-[11px] font-medium" style={{ color: "var(--primary)" }}>
          {role}
        </p>
        <p className="mt-1 text-xs leading-relaxed muted">{detail}</p>
      </div>
    </div>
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
          Who built this, who helped, and exactly what the third-party material and open-source tools in it rest on.
          Nothing on this page is a formality: a study tool that borrows — a diagram, a model, an idea — should say
          so, plainly and in one place.
        </p>

        <section className="mt-8 grid gap-4 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <Person
              name="Yash"
              role="Creator, Architect & Lead Developer"
              tone="primary"
              initials="Y"
              lines={[
                "Product vision, roadmap & every feature direction",
                "Full-stack engineering (front end, APIs & engines)",
                "UI/UX design, typography & light/dark themes",
                "Database schema, Postgres queries & RLS rules",
                "Google OAuth, guest mode & cloud sync",
                "Production deployment, secrets & operations",
                "2002–2026 JEE Main PYQ bank curation & 80-chapter syllabus map",
                "Answer-key, bonus-question & diagram quality audits",
                "NTA CBT mock runner, 5-state palette & marking schemes",
                "2025–2026 real date & shift mock rules (no-mixing policy)",
                "A4 PDF export pipeline (Paper, Answer Key & Solutions)",
                "Multi-provider AI solution chain & LaTeX verification",
                "Admin publishing, triage & solution-health console",
                "Student analytics, feedback flow & privacy standards",
              ]}
              note="Every feature, constraint, and quality standard in this project started with him. From curating authentic JEE Main papers and refusing synthetic filler questions, to designing the CBT mock rules, A4 exports, database security, and multi-provider AI verification — the architecture, product judgement, and final call on every detail are his."
            />
          </div>
          <div className="lg:col-span-2">
            <Person
              name="AI Agent"
              role="Co-creator"
              tone="accent"
              initials="AI"
              lines={[
                "Coding alongside the creator",
                "UI & component implementation",
                "Debate, code review & debugging",
                "Automated engine & render tests",
                "Documentation & refactoring",
                "Auditing bank counts & edge cases",
              ]}
              note="An AI coding agent working under the creator's direction. It writes code, challenges assumptions, and maintains the automated test suite — while the product direction, taste, and final decisions belong to the creator."
            />
          </div>
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-bold tracking-tight">With thanks</h2>
          <p className="mt-1 text-sm muted">
            The AI inference platforms and educational sources that do real work inside this app.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Thanks
              icon="sparkles"
              name="Google Gemini"
              role="AI solutions engine — worked solutions & diagram vision"
              href="https://deepmind.google/models/gemini/"
              hrefLabel="Google Gemini"
            >
              <p>
                Gemini writes step-by-step worked solutions in LaTeX when a student asks &ldquo;how&rdquo; on a
                question, including inspecting attached question diagrams directly when solving figure-based problems.
              </p>
              <p className="mt-2">
                What any model writes is never trusted blindly — a solution is shown only after it is derived honestly
                and verified against the printed answer key.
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
                LaTeX solution contract, writing crisp step-by-step derivations for text-based questions.
              </p>
              <p className="mt-2">
                Just like every other model in the chain, every derivation Groq returns must pass the answer-key and
                KaTeX checks before a student ever sees it.
              </p>
            </Thanks>
            <Thanks
              icon="sparkles"
              name="GitHub Models"
              role="AI model gateway — text & diagram vision"
              href="https://github.com/marketplace/models"
              hrefLabel="github.com/marketplace/models"
            >
              <p>
                GitHub Models provides free-tier access to multimodal models (including GPT-4o / GPT-4.1 and Llama Vision)
                so both text and diagram questions stay supported when primary quotas reset.
              </p>
              <p className="mt-2">
                Every response follows the same blind first-pass rules, length discipline, LaTeX gate, and answer-key
                verification.
              </p>
            </Thanks>
            <Thanks
              icon="sparkles"
              name="SambaNova"
              role="Fast AI inference — text & diagram vision"
              href="https://cloud.sambanova.ai/"
              hrefLabel="cloud.sambanova.ai"
            >
              <p>
                SambaNova supplies fast inference for Llama 3.3 and multimodal Llama 4 Maverick / Scout models, helping
                handle both step-by-step text derivations and diagram-based physics, chemistry, and maths questions.
              </p>
              <p className="mt-2">
                All outputs pass through the same anti-key-forcing, KaTeX, and official answer verification pipeline.
              </p>
            </Thanks>
            <Thanks
              icon="sparkles"
              name="Cloudflare Workers AI"
              role="Edge AI inference — text & diagram vision"
              href="https://developers.cloudflare.com/workers-ai/"
              hrefLabel="developers.cloudflare.com/workers-ai"
            >
              <p>
                Cloudflare Workers AI adds daily Neuron-backed free inference for Llama 4 Scout, Llama 3.2 Vision, and
                Llama 3.3 models in the adaptive provider pool.
              </p>
              <p className="mt-2">
                Every derivation is held to the exact same KaTeX typesetting and answer-key verification standard.
              </p>
            </Thanks>
            <Thanks
              icon="sparkles"
              name="OpenRouter"
              role="AI model gateway — fallback text & vision"
              href="https://openrouter.ai/"
              hrefLabel="openrouter.ai"
            >
              <p>
                OpenRouter provides unified gateway access to curated free text and vision models when primary
                providers hit rate limits or daily quotas, keeping the &ldquo;how&rdquo; button working.
              </p>
              <p className="mt-2">
                Every response routed through OpenRouter follows the same schema, LaTeX quality gate, and printed
                answer-key verification as the rest of the chain.
              </p>
            </Thanks>
            <Thanks
              icon="sparkles"
              name="NVIDIA NIM"
              role="Developer AI inference — optional text & vision"
              href="https://build.nvidia.com/"
              hrefLabel="build.nvidia.com"
            >
              <p>
                Supported in the adaptive AI router for Llama 3.3, Nemotron, and Llama 3.2 Vision models whenever an
                NVIDIA developer key is configured.
              </p>
              <p className="mt-2">
                Held to the same blind derivation, KaTeX rendering, and official answer-key checks as every other
                provider.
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

        <section className="mt-10">
          <h2 className="text-xl font-bold tracking-tight">Open-source stack &amp; infrastructure</h2>
          <p className="mt-1 text-sm muted">
            The libraries and platforms that hold the question bank, math typesetting, charts, and live site together.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <StackItem
              icon="layers"
              name="Next.js & React"
              role="App framework & UI runtime"
              detail="App Router pages, server API routes, and client interactivity across the generator and CBT runner."
            />
            <StackItem
              icon="file"
              name="KaTeX"
              role="Mathematics & chemistry typesetting"
              detail="Renders every question statement, option, and step-by-step derivation cleanly on screen and in A4 PDFs."
            />
            <StackItem
              icon="chart"
              name="Chart.js"
              role="Performance & accuracy graphs"
              detail="Powers score progression, subject comparisons, and mock-by-mock trend charts."
            />
            <StackItem
              icon="database"
              name="Supabase"
              role="Postgres database, auth & storage"
              detail="Stores the PYQ bank, chapter coverage, user progress, mock attempts, and question diagrams behind RLS."
            />
            <StackItem
              icon="cloud"
              name="Vercel"
              role="Hosting & serverless deployment"
              detail="Builds and serves the production app and API endpoints globally."
            />
            <StackItem
              icon="check"
              name="TypeScript & Tailwind CSS"
              role="Type safety & styling system"
              detail="Keeps the paper engine, scoring logic, and responsive light/dark interface consistent."
            />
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
            Main, Examside, Google, Groq, GitHub, SambaNova, Cloudflare, OpenRouter, or NVIDIA. All names and marks
            belong to their owners and are used only to describe what a thing is.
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
