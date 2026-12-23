import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Terms",
  description: "The terms under which Fux your JEE can be used, and what it does not promise.",
  path: "/terms",
});

/**
 * The terms page Google asks every OAuth client to link to.
 *
 * Short and honest: this is a study tool, the questions belong to NTA, written
 * solutions are machine-written and checked but not infallible, and there is no
 * guarantee of uptime or of marks.
 */
export default function TermsPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold tracking-tight">Terms of use</h1>
      <p className="mt-1 text-sm muted">Last updated 10 December 2026.</p>

      <div className="mt-6 space-y-6 text-sm leading-relaxed">
        <section>
          <h2 className="text-base font-semibold">What this is</h2>
          <p className="mt-1.5 muted">
            Fux your JEE is a free study tool that assembles practice papers from previous-year JEE Main
            questions and can show a worked solution for any question you are stuck on. There is no account fee,
            no subscription and no advertising.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Question papers belong to NTA</h2>
          <p className="mt-1.5 muted">
            Every question is reproduced from an official JEE Main paper published by the National Testing
            Agency, together with its printed answer key. The questions, options and diagrams are NTA&rsquo;s
            material and are used here for study only. This site is not affiliated with, endorsed by or
            connected to NTA or any coaching institute.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Machine-written solutions</h2>
          <p className="mt-1.5 muted">
            A written solution is produced by a language model and is shown only after it agrees with the
            printed answer key and survives a rendering check. That makes it unlikely to be wrong — it does not
            make it official, and it can still be unclear or terse. Where a solution is marked as coming from
            the official paper, it is the printed one.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">No promises</h2>
          <p className="mt-1.5 muted">
            The site is run by one person as a project. It is offered as it is, without warranty of any kind:
            not of availability, not of accuracy, and certainly not of the marks you will score. If a question
            or a solution looks wrong, say so on the feedback page — those reports are read and fixed.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Fair use</h2>
          <p className="mt-1.5 muted">
            Use it for your own preparation, and share it with classmates. Do not scrape the question bank, do
            not resell the papers, and do not upload anything unlawful or attempt to break other people&rsquo;s
            accounts. Access may be rate-limited to keep the site usable for everyone; the limits exist to stop
            bulk extraction, not to stop studying.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Changes</h2>
          <p className="mt-1.5 muted">
            These terms and the site itself may change as it develops. The date at the top of this page is the
            date of the last change.
          </p>
        </section>
      </div>

      <p className="mt-8 text-xs muted">
        <Link className="underline" href="/privacy">
          Privacy
        </Link>{" "}
        ·{" "}
        <Link className="underline" href="/credits">
          Credits
        </Link>{" "}
        ·{" "}
        <Link className="underline" href="/">
          Back to the app
        </Link>
      </p>
    </main>
  );
}
