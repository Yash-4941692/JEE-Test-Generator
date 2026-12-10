import Link from "next/link";

export default function NotFound() {
  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <div className="card max-w-md p-8 text-center">
        <p className="text-5xl font-black" style={{ color: "var(--primary)" }}>404</p>
        <h1 className="mt-2 text-xl font-bold">Page not found</h1>
        <p className="mt-1.5 text-sm muted">
          This paper, report or page doesn&apos;t exist in your workspace.
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Link href="/dashboard" className="btn btn-primary btn-sm">Go to dashboard</Link>
          <Link href="/chapters" className="btn btn-secondary btn-sm">Browse syllabus</Link>
        </div>
      </div>
    </div>
  );
}
