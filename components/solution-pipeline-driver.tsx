"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { runGeminiCondense, runSolutionWorker } from "@/lib/api-client";

/**
 * Keeps the solution pipeline moving while the admin is on the site.
 *
 * No interface at all: this is the "the site writes solutions all the time"
 * half. The admin panel has the report and the buttons; this just makes sure a
 * normal browsing session drains the backlog in the background, two questions at
 * a time, without competing with the panel's own drain (which claims its own
 * rows, so the two never write the same question twice).
 */

const WORKER_SWITCH = "fux-solution-worker";
const INTERVAL_MS = 120_000;
const BATCH = 2;

export function SolutionPipelineDriver() {
  const { isAdmin, loading } = useAuth();
  const pathname = usePathname();

  useEffect(() => {
    if (loading || !isAdmin) return;
    // The admin page runs its own drain; two drivers there would just split the
    // same queue between them.
    if (pathname.startsWith("/admin")) return;
    if (localStorage.getItem(WORKER_SWITCH) === "off") return;

    let stopped = false;
    let condenseDone = false;

    const tick = async () => {
      if (stopped || document.hidden) return;
      try {
        await runSolutionWorker({ action: "run", batch: BATCH });
      } catch {
        /* offline, signed out, model busy — the next tick tries again */
      }
      if (!stopped && !condenseDone && !document.hidden) {
        try {
          const result = await runGeminiCondense(BATCH);
          if (result.remaining === 0) condenseDone = true;
        } catch {
          /* retry on the next tick */
        }
      }
    };

    const first = setTimeout(() => void tick(), 20_000);
    const timer = setInterval(() => void tick(), INTERVAL_MS);

    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [isAdmin, loading, pathname]);

  return null;
}
