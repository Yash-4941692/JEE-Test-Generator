import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy",
  description:
    "What Fux your JEE stores, what it never stores, and what briefly leaves the server when a worked solution is written.",
  path: "/privacy",
});

/**
 * The privacy page Google asks every OAuth client to have a link to.
 *
 * It is written to be true rather than reassuring: it names the tables, the
 * storage, the two third parties that see a request (Supabase and whichever AI
 * provider writes a solution) and what exactly travels to each.
 */
export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold tracking-tight">Privacy</h1>
      <p className="mt-1 text-sm muted">Last updated 10 December 2026.</p>

      <div className="mt-6 space-y-6 text-sm leading-relaxed">
        <section>
          <h2 className="text-base font-semibold">Who runs this site</h2>
          <p className="mt-1.5 muted">
            Fux your JEE is a personal study project run by Yash Sharma. Questions, questions about this page,
            or requests to delete your data can be sent through the{" "}
            <Link className="underline" href="/feedback">
              feedback page
            </Link>{" "}
            or to the address shown in the account menu.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">What is stored, and where</h2>
          <ul className="mt-1.5 list-inside list-disc space-y-1 muted">
            <li>
              <strong>Your account</strong> — email address, display name and profile picture URL, as returned by
              Google when you sign in with Google, or the email you used for a magic link.
            </li>
            <li>
              <strong>Your work</strong> — the chapters you selected, papers you generated (the question IDs and
              the title), mock attempts and their answers, and your votes on written solutions.
            </li>
            <li>
              <strong>Feedback</strong> — anything you type into the feedback form, which may include your email
              if you choose to add it.
            </li>
          </ul>
          <p className="mt-2 muted">
            All of it lives in a Supabase Postgres database (EU/Asia region as configured on the project). Row
            Level Security is on: a signed-in account can read its own rows and no one else&rsquo;s. Guests who
            never sign in have no rows on the server at all — their papers sit in this browser&rsquo;s local
            storage and disappear when the browser data is cleared.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">What is never stored</h2>
          <p className="mt-1.5 muted">
            Passwords (sign-in is delegated to Google or to a one-time email link, so this site never sees one),
            payment details (there is nothing to pay for), and advertising identifiers (there is no advertising
            or third-party tracker on any page).
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">What leaves the server when a solution is written</h2>
          <p className="mt-1.5 muted">
            When you press &ldquo;how&rdquo; on a question, the question statement, its options and its printed
            answer key are sent to a language-model provider so it can write the worked solution. No account
            detail, email address or name travels with that request — it is a question, not a person. Providers
            are asked in turn (Google Gemini first; Groq, OpenRouter or Mistral when Google is rate-limited or
            unavailable), and the answer that comes back is checked against the printed answer key before it is
            shown to anyone.
          </p>
          <p className="mt-2 muted">
            Diagrams and question text were produced from official JEE Main papers and are stored with the
            question bank; nothing you do on the site trains a model.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Cookies and local storage</h2>
          <p className="mt-1.5 muted">
            One cookie holds your Supabase session, so you stay signed in between visits. Guest mode uses
            browser local storage for the same purpose. There are no analytics cookies, no advertising cookies
            and no cross-site tracking.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold">Your control over it</h2>
          <p className="mt-1.5 muted">
            You can delete any paper or attempt from its own page, change your display name from the account
            menu, and sign out at any time. To have your account and everything attached to it removed, send a
            request through the feedback page — it is read and acted on manually.
          </p>
        </section>
      </div>

      <p className="mt-8 text-xs muted">
        <Link className="underline" href="/credits">
          Credits
        </Link>{" "}
        ·{" "}
        <Link className="underline" href="/terms">
          Terms
        </Link>{" "}
        ·{" "}
        <Link className="underline" href="/">
          Back to the app
        </Link>
      </p>
    </main>
  );
}
