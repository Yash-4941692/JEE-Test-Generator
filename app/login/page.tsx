import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerUserSafe } from "@/lib/supabase/server";
import { Icon } from "@/components/icons";
import { BrandLockup } from "@/components/brand";
import { pageMetadata } from "@/lib/site";
import { LoginForm } from "./login-form";
import { ThemeToggle } from "@/components/theme-provider";

export const metadata = pageMetadata({
  title: "Sign in",
  description:
    "Sign in with Google or email to sync your JEE Main chapters, generated papers, and mock test history.",
  path: "/login",
});

export default async function LoginPage() {
  const user = await getServerUserSafe();
  if (user) redirect("/dashboard");

  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden p-10 lg:flex" style={{ backgroundColor: "var(--surface)" }}>
        <div
          className="pointer-events-none absolute -left-20 top-24 h-96 w-96 rounded-full blur-3xl"
          style={{ background: "radial-gradient(circle, color-mix(in srgb, var(--primary) 30%, transparent), transparent 65%)" }}
        />
        <Link href="/">
          <BrandLockup size={36} />
        </Link>

        <div className="relative max-w-md">
          <h1 className="text-3xl font-black leading-tight tracking-tight">
            Your syllabus. Your history. Your next paper.
          </h1>
          <p className="mt-3 text-sm leading-relaxed muted">
            Sync your selected chapters, in-progress mock tests, generated papers and performance
            history across every device. Guest progress can be merged in one click.
          </p>
          <ul className="mt-6 space-y-3 text-sm">
            {[
              "Resume a 3-hour mock exactly where you left it",
              "Chapter-wise accuracy and weakest-first review",
              "Sunday full-length mock with NTA palette",
            ].map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full" style={{ backgroundColor: "var(--success-soft)", color: "var(--success)" }}>
                  <Icon name="check" size={12} />
                </span>
                <span className="soft">{t}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs muted">JEE Main · Physics, Chemistry, Mathematics</p>
      </div>

      <div className="flex flex-col p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold lg:invisible">
            <Icon name="arrowLeft" size={16} /> Back
          </Link>
          <ThemeToggle compact />
        </div>

        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <Suspense fallback={<div className="h-72" />}>
            <LoginForm />
          </Suspense>
          <p className="mt-8 text-center text-xs muted">
            By continuing you agree to practise with authentic previous-year questions only.
          </p>
        </div>
      </div>
    </div>
  );
}
