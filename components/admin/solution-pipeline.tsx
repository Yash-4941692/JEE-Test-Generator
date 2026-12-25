"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  PipelineBusyError,
  fetchSolutionPipeline,
  runSolutionWorker,
  type SolutionJobRow,
  type SolutionWorkerStats,
} from "@/lib/api-client";
import { formatCountdown, formatRestartClock, type RestartSummary } from "@/lib/ai/restart";
import { Icon } from "@/components/icons";
import { Notice, Spinner } from "@/components/ui";

/**
 * The only place the solution pipeline is visible.
 *
 * Students never see any of this: the queue, the counts and the failures are the
 * admin's office. What they see is that the worked solution is simply there.
 */

const WORKER_SWITCH = "fux-solution-worker";
const BATCH = 4;

export function SolutionPipeline() {
  const [stats, setStats] = useState<SolutionWorkerStats | null>(null);
  const [recent, setRecent] = useState<SolutionJobRow[]>([]);
  const [restart, setRestart] = useState<RestartSummary | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"run" | "drain" | "retry" | "pause" | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [auto, setAuto] = useState(false);
  const drainRef = useRef(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const data = await fetchSolutionPipeline();
      if (!mounted.current) return;
      setStats(data.stats);
      setRecent(data.recent);
      if (data.restart) setRestart(data.restart);
      setError(null);
    } catch (e) {
      if (!mounted.current) return;
      setError(e instanceof Error ? e.message : "Could not read the pipeline.");
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    return () => {
      mounted.current = false;
      drainRef.current = false;
      clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!restart) return;
    const hasFuture =
      (!restart.readyNow && Boolean(restart.restartAt)) ||
      (!restart.visionReadyNow && Boolean(restart.visionRestartAt));
    if (!hasFuture) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [restart]);

  // Auto-run is the default: the point of the pipeline is that nobody has to
  // remember to press anything. Turning it off sticks, per browser.
  useEffect(() => {
    if (localStorage.getItem(WORKER_SWITCH) === "off") {
      setAuto(false);
      return;
    }
    setAuto(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      void fetchSolutionPipeline()
        .then((data) => {
          if (cancelled || !mounted.current) return;
          setStats(data.stats);
          setRecent(data.recent);
          if (data.restart) setRestart(data.restart);
          if (!data.stats?.paused && Number(data.stats?.pending ?? 0) > 0) {
            void drain();
          }
        })
        .catch(() => {
          if (!cancelled && mounted.current) void drain();
        });
    }, 2500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // drain is intentionally not a dependency: this runs once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const say = (line: string) =>
    setLog((prev) => [`${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} · ${line}`, ...prev].slice(0, 8));

  const sleepWhileDraining = async (ms: number) => {
    const deadline = Date.now() + ms;
    while (drainRef.current && mounted.current && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(400, Math.max(50, deadline - Date.now()))));
    }
  };

  const tick = useCallback(async (textOnly = false) => {
    const result = await runSolutionWorker({ action: "run", batch: BATCH, ...(textOnly ? { textOnly: true } : {}) });
    if (result.stats) setStats(result.stats);
    if (result.restart) setRestart(result.restart);
    const processed = result.processed ?? [];
    const done = processed.filter((item) => item.status === "cached" || item.status === "ai_verified").length;
    const failed = processed.filter((item) => item.status === "unavailable").length;
    const requeued = result.partial ? Math.max(0, BATCH - processed.length) : 0;
    if (processed.length) {
      say(
        `${done} written${failed ? `, ${failed} set aside` : ""}${
          result.partial ? (requeued > 0 ? `, ${requeued} re-queued` : ", rest re-queued") : ""
        } · ${result.stats?.pending ?? "?"} queued`,
      );
    }
    return {
      took: processed.length,
      partial: Boolean(result.partial),
      restart: result.restart,
      stats: result.stats,
    };
  }, []);

  async function workOnce() {
    setBusy("run");
    setError(null);
    try {
      await tick(false);
      await refresh();
    } catch (e) {
      if (e instanceof PipelineBusyError && e.restart) setRestart(e.restart);
      setError(e instanceof Error ? e.message : "The pipeline could not run.");
    } finally {
      setBusy(null);
    }
  }

  async function drain() {
    if (drainRef.current) {
      drainRef.current = false;
      setBusy(null);
      say("stopped");
      return;
    }
    drainRef.current = true;
    setBusy("drain");
    setError(null);
    let consecutiveReadyBusy = 0;
    let consecutiveErrors = 0;
    let textOnlyNext = false;
    try {
      // Keep draining until the queue is genuinely empty or the admin stops it.
      while (drainRef.current && mounted.current) {
        try {
          const outcome = await tick(textOnlyNext);
          consecutiveReadyBusy = 0;
          consecutiveErrors = 0;
          setError(null);
          if (outcome.restart?.visionReadyNow) {
            textOnlyNext = false;
          }
          if (outcome.took === 0 && !outcome.partial) {
            if (textOnlyNext && Number(outcome.stats?.pending ?? 0) > 0) {
              textOnlyNext = false;
              if (outcome.restart?.visionReadyNow) continue;
              const targetAt = outcome.restart?.visionRestartAt;
              if (targetAt && targetAt > Date.now()) {
                say(`only diagrams left · waiting until ${formatRestartClock(targetAt)}`);
                await sleepWhileDraining(targetAt - Date.now() + 1000);
                continue;
              }
            }
            say("queue empty");
            break;
          }
          if (outcome.partial && outcome.restart) {
            const r = outcome.restart;
            if (!r.readyNow && r.restartAt) {
              const waitMs = r.restartAt - Date.now();
              if (waitMs > 0) {
                say(`waiting ${formatCountdown(r.restartAt)} for ${r.providerLabel ?? "provider"}`);
                await sleepWhileDraining(waitMs + 1000);
                continue;
              }
            }
          }
        } catch (e) {
          if (e instanceof PipelineBusyError && e.restart) {
            const r = e.restart;
            setRestart(r);
            if (!textOnlyNext && !r.visionReadyNow && r.readyNow && !e.onlyDiagramsLeft && consecutiveReadyBusy < 2) {
              consecutiveReadyBusy += 1;
              consecutiveErrors = 0;
              textOnlyNext = true;
              say(`switching to text-only queue via ${r.providerLabel ?? "ready provider"}`);
              await sleepWhileDraining(Math.min(5000, consecutiveReadyBusy * 1500));
              continue;
            }
            if (r.visionReadyNow) {
              textOnlyNext = false;
            }
            const targetAt = r.readyNow ? (e.onlyDiagramsLeft ? r.visionRestartAt : null) : r.restartAt;
            const targetLabel = r.readyNow ? r.visionProviderLabel : r.providerLabel;
            if (targetAt) {
              const waitMs = targetAt - Date.now();
              if (waitMs > 0) {
                say(`waiting until ${formatRestartClock(targetAt)} (${targetLabel ?? "rate limit"})`);
                setError(
                  r.readyNow
                    ? `Only diagram questions remain; waiting automatically until ${formatRestartClock(targetAt)}.`
                    : `Providers are resting; will resume automatically at ${formatRestartClock(targetAt)} (${targetLabel ?? "rate limit"}).`,
                );
                await sleepWhileDraining(waitMs + 1000);
                consecutiveReadyBusy = 0;
                consecutiveErrors = 0;
                setError(null);
                continue;
              }
            }
          }
          consecutiveErrors += 1;
          if (consecutiveErrors <= 5 && drainRef.current && mounted.current) {
            const backoffMs = consecutiveErrors * 5000;
            const msg = e instanceof Error ? e.message : "transient error";
            say(`retrying in ${Math.round(backoffMs / 1000)}s (${msg})`);
            await sleepWhileDraining(backoffMs);
            continue;
          }
          throw e;
        }
      }
      await refresh();
    } catch (e) {
      if (e instanceof PipelineBusyError && e.restart) setRestart(e.restart);
      setError(e instanceof Error ? e.message : "The pipeline stopped: the model may be busy.");
    } finally {
      drainRef.current = false;
      setBusy(null);
    }
  }

  async function retryFailed() {
    setBusy("retry");
    setError(null);
    try {
      const result = await runSolutionWorker({ action: "retry_failed" });
      if (result.stats) setStats(result.stats);
      say(`${result.retried ?? 0} failed questions queued again`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reset the failures.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleSwitch() {
    if (!stats) return;
    setBusy("pause");
    setError(null);
    const next = stats.paused;
    try {
      const result = await runSolutionWorker({ action: next ? "resume" : "pause" });
      if (result.stats) setStats(result.stats);
      if (next) {
        localStorage.setItem(WORKER_SWITCH, "on");
        setAuto(true);
      } else {
        localStorage.setItem(WORKER_SWITCH, "off");
        setAuto(false);
        drainRef.current = false;
      }
      say(next ? "pipeline resumed" : "pipeline paused");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change the pipeline switch.");
    } finally {
      setBusy(null);
    }
  }

  const total = stats?.questions ?? 0;
  const solved = stats?.solved ?? 0;
  const percent = total ? Math.round((solved / total) * 100) : 0;
  const remaining = Math.max(total - solved, 0);

  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 font-semibold">
            <Icon name="sparkles" size={16} style={{ color: "var(--primary)" }} /> Solution pipeline
          </p>
          <p className="mt-1 text-xs muted">
            Worked solutions are written in the background, a few at a time, until every question has one. New
            questions join the queue automatically. Students never see this panel — they just find the solution
            written.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void workOnce()}
            disabled={busy !== null || stats?.paused}
          >
            {busy === "run" ? <Spinner size={13} /> : <Icon name="play" size={13} />} Work now
          </button>
          <button
            type="button"
            className={busy === "drain" ? "btn btn-danger btn-sm" : "btn btn-primary btn-sm"}
            onClick={() => void drain()}
            disabled={busy !== null && busy !== "drain"}
          >
            {busy === "drain" ? <Spinner size={13} /> : <Icon name="refresh" size={13} />}
            {busy === "drain" ? "Stop" : "Drain backlog"}
          </button>
        </div>
      </div>

      {error && (
        <Notice tone="warn" icon="alert" title="Pipeline">
          {error}
        </Notice>
      )}

      {restart && (
        <div
          className="rounded-xl border px-3.5 py-2.5 text-xs"
          style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold">
              <Icon
                name={restart.readyNow ? "check" : "timer"}
                size={14}
                style={{ color: restart.readyNow ? "var(--success)" : "var(--warn)" }}
              />
              {!restart.readyNow
                ? restart.restartAt
                  ? restart.restartAt > now
                    ? `Restart at ${formatRestartClock(restart.restartAt, now)} (in ${formatCountdown(restart.restartAt, now)})`
                    : "Cooldown finished — ready to restart now"
                  : "Action needed before restarting"
                : restart.visionReadyNow
                  ? "Ready for all questions (text & diagrams)"
                  : restart.visionRestartAt && restart.visionRestartAt > now
                    ? `Writing text questions via ${restart.providerLabel} · Diagram questions wait until ${formatRestartClock(restart.visionRestartAt, now)} (${formatCountdown(restart.visionRestartAt, now)})`
                    : `Writing text questions via ${restart.providerLabel} · Diagram providers ready to retry`}
            </span>
            {!restart.readyNow && restart.providerLabel ? (
              <span className="badge badge-warn">
                {restart.providerLabel}
                {restart.reason ? ` · ${restart.reason}` : ""}
              </span>
            ) : restart.readyNow && restart.visionReadyNow ? (
              <span className="badge badge-success">
                {restart.visionProviderLabel
                  ? `vision: ${restart.visionProviderLabel}${restart.providerLabel && restart.providerLabel !== restart.visionProviderLabel ? ` · text: ${restart.providerLabel}` : ""}`
                  : "text & diagrams active"}
              </span>
            ) : restart.readyNow && restart.visionProviderLabel ? (
              <span className="badge">
                vision: {restart.visionProviderLabel}
                {restart.visionReason ? ` · ${restart.visionReason}` : ""}
              </span>
            ) : null}
          </div>
          {!restart.readyNow && restart.perProvider.some((p) => !p.readyNow) ? (
            <p className="mt-1 text-[11px] muted">
              {restart.perProvider
                .filter((p) => !p.readyNow)
                .map((p) =>
                  p.restartAt
                    ? `${p.label}${p.supportsVision ? " (vision)" : ""}: ${formatRestartClock(p.restartAt, now)}`
                    : `${p.label}: ${p.reason ?? "needs action"}`,
                )
                .join(" · ")}
            </p>
          ) : null}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-end justify-between gap-3">
          <p className="text-sm font-semibold">
            {solved.toLocaleString("en-IN")}
            <span className="muted"> / {total.toLocaleString("en-IN")} questions have a worked solution</span>
          </p>
          <span className="text-sm font-bold" style={{ color: "var(--primary)" }}>{percent}%</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full" style={{ backgroundColor: "var(--surface-3)" }}>
          <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(percent, 1)}%`, backgroundColor: "var(--primary)" }} />
        </div>
        <p className="text-[11px] muted">
          {remaining.toLocaleString("en-IN")} to go · {stats?.pending ?? "—"} queued · {stats?.running ?? 0} being
          written right now · {stats?.failed ?? 0} set aside
          {stats?.paused ? " · pipeline paused" : ""}
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {[
          { label: "Written in the last 24 h", value: stats ? stats.done_24h.toLocaleString("en-IN") : "—", hint: `${stats?.failed_24h ?? 0} set aside` },
          { label: "Official solutions", value: stats ? stats.official.toLocaleString("en-IN") : "—", hint: "kept exactly as published" },
          { label: "Queue", value: stats ? (stats.pending + stats.running).toLocaleString("en-IN") : "—", hint: "waiting to be written" },
        ].map((cell) => (
          <div key={cell.label} className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}>
            <p className="text-[11px] muted">{cell.label}</p>
            <p className="text-lg font-bold leading-tight">{cell.value}</p>
            <p className="text-[11px] muted">{cell.hint}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void retryFailed()} disabled={busy !== null}>
          {busy === "retry" ? <Spinner size={13} /> : <Icon name="refresh" size={13} />} Retry{" "}
          {stats?.failed ?? 0} set-aside questions
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void toggleSwitch()} disabled={busy !== null || !stats}>
          {busy === "pause" ? <Spinner size={13} /> : <Icon name={stats?.paused ? "play" : "lock"} size={13} />}
          {stats?.paused ? "Resume pipeline" : "Pause pipeline"}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            const next = !auto;
            setAuto(next);
            localStorage.setItem(WORKER_SWITCH, next ? "on" : "off");
            say(next ? "auto-run on while this tab is open" : "auto-run off");
          }}
          aria-pressed={auto}
        >
          <Icon name={auto ? "check" : "x"} size={13} /> Auto-run on this page
        </button>
      </div>

      {log.length > 0 && (
        <ul className="space-y-0.5 text-[11px] muted">
          {log.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}

      {recent.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs font-semibold" style={{ color: "var(--fg-soft)" }}>
            Last outcomes ({recent.length})
          </summary>
          <ul className="mt-2 divide-y" style={{ borderColor: "var(--border)" }}>
            {recent.map((job) => (
              <li key={`${job.question_id}-${job.finished_at}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1 text-[11px]">
                <span className="font-mono">{job.question_id}</span>
                <span className={job.status === "done" ? "badge badge-success" : "badge badge-warn"}>{job.status}</span>
                <span className="muted truncate">
                  {job.subject ? `${job.subject} · ${job.chapter}` : ""}
                  {job.note ? ` — ${job.note}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-[11px] muted">
        It also runs on its own while you use the site, so this tab does not have to stay open on this page.
      </p>
    </section>
  );
}
