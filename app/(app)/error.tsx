"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Icon } from "@/components/icons";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[app]", error);
  }, [error]);

  return (
    <div className="grid min-h-[60vh] place-items-center">
      <div className="card max-w-md p-8 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
          <Icon name="alert" size={22} />
        </span>
        <h1 className="mt-3 text-xl font-bold">Something went wrong</h1>
        <p className="mt-1.5 text-sm muted">
          {error.message || "An unexpected error occurred while loading this screen."}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <button className="btn btn-secondary btn-sm" onClick={reset}>Try again</button>
          <Link href="/dashboard" className="btn btn-primary btn-sm">Dashboard</Link>
        </div>
      </div>
    </div>
  );
}
