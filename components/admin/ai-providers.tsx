"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAiStatus, type AiStatus, type AiProbe } from "@/lib/api-client";
import { formatCountdown, formatRestartClock } from "@/lib/ai/restart";
import { Icon } from "@/components/icons";
import { Spinner } from "@/components/ui";

/**
 * Which model writes the solutions right now.
 *
 * The site is not built around one vendor: when Gemini is rate-limited the
 * writer moves to the next key on the list. That is only reassuring if the
 * admin can *see* it, so this card names every provider, which one answered
 * last, and who is resting and why.
 */
export function AiProvidersCard() {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [probes, setProbes] = useState<AiProbe[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const lastAutoRefreshRef = useRef(0);

  const load = useCallback(async () => {
    try {
      setStatus(await fetchAiStatus());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read AI status.");
    }
  }, []);

  // "ready" only means a key exists. This asks each vendor a one-line question
  // and shows what it actually said — retired model id, privacy opt-out, no API
  // access on the plan, or the plain truth that it answered.
  const probe = useCallback(async () => {
    setProbing(true);
    try {
      const next = await fetchAiStatus(true);
      setStatus(next);
      setProbes(next.probes ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not test the providers.");
    } finally {
      setProbing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const hasFutureWait =
      Boolean(status?.restart?.restartAt && status.restart.restartAt > Date.now()) ||
      Boolean(status?.providers.some((p) => p.cooling || (p.restartAt && p.restartAt > Date.now())));
    if (!hasFutureWait) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);

  // Auto-refresh once when an active cooldown/restart countdown reaches 0 so
  // expired rate-limit badges clear without requiring a manual Refresh click.
  useEffect(() => {
    if (!status) return;
    const expired = status.providers.some(
      (p) =>
        (p.coolingUntil && p.coolingUntil <= now) ||
        (!p.needsAction && p.restartAt && p.restartAt <= now),
    );
    if (expired && now - lastAutoRefreshRef.current > 5000) {
      lastAutoRefreshRef.current = now;
      void load();
    }
  }, [now, status, load]);

  if (error) {
    return (
      <div className="card p-4 text-xs" style={{ color: "var(--danger)" }}>
        {error}
      </div>
    );
  }

  if (!status) {
    return (
      <div className="card flex items-center gap-2 p-4 text-xs muted">
        <Spinner size={14} /> Reading AI providers…
      </div>
    );
  }

  if (!status.configured) {
    return (
      <div className="card p-4 text-xs" style={{ color: "var(--warn)" }}>
        No AI provider is configured. Add <code>GROQ_API_KEY</code>, <code>GEMINI_API_KEY</code>,{" "}
        <code>OPENROUTER_API_KEY</code>, <code>COHERE_API_KEY</code>, or <code>REQUESTY_API_KEY</code> in
        Vercel, then redeploy.
      </div>
    );
  }

  const missing = status.available.filter((item) => !item.configured).map((item) => item.id);

  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
          <Icon name="sparkles" size={14} /> AI providers
          <span className="badge">{status.configured} configured</span>
          {status.restart ? (
            !status.restart.readyNow ? (
              status.restart.restartAt ? (
                <span className="badge badge-warn">
                  {status.restart.restartAt > now
                    ? `restart at ${formatRestartClock(status.restart.restartAt, now)} (${formatCountdown(status.restart.restartAt, now)})`
                    : "ready to restart now"}
                </span>
              ) : (
                <span className="badge badge-warn">{status.restart.reason ?? "action needed"}</span>
              )
            ) : !status.restart.visionReadyNow && status.restart.visionRestartAt && status.restart.visionRestartAt > now ? (
              <>
                <span className="badge badge-success">
                  {status.restart.providerLabel ? `${status.restart.providerLabel} active (text)` : "text active"}
                </span>
                <span className="badge">
                  diagrams at {formatRestartClock(status.restart.visionRestartAt, now)} (
                  {formatCountdown(status.restart.visionRestartAt, now)})
                </span>
              </>
            ) : !status.restart.visionReadyNow ? (
              <>
                <span className="badge badge-success">
                  {status.restart.providerLabel ? `${status.restart.providerLabel} active (text)` : "text active"}
                </span>
                <span className="badge badge-warn">{status.restart.visionReason ?? "diagrams waiting"}</span>
              </>
            ) : (
              <span className="badge badge-success">ready for all (text &amp; diagrams)</span>
            )
          ) : null}
        </p>
        <div className="flex items-center gap-1.5">
          <button className="btn btn-sm" onClick={() => void probe()} disabled={probing}>
            {probing ? <Spinner size={13} /> : <Icon name="sparkles" size={13} />}
            {probing ? "Testing…" : "Test providers"}
          </button>
          <button className="btn btn-sm" onClick={() => void load()} disabled={probing}>
            <Icon name="refresh" size={13} /> Refresh
          </button>
        </div>
      </div>

      <ul className="mt-2 space-y-1.5">
        {status.providers.map((provider, index) => {
          const waiting = Boolean(provider.cooling || (provider.restartAt && provider.restartAt > now) || provider.needsAction);
          const tone = waiting ? "var(--warn)" : "var(--success)";
          const waitUntil =
            provider.restartAt && provider.restartAt > now
              ? provider.restartAt
              : provider.coolingUntil && provider.coolingUntil > now
                ? provider.coolingUntil
                : provider.cooling && provider.cooldownSeconds > 0
                  ? now + provider.cooldownSeconds * 1000
                  : null;
          return (
            <li key={provider.id} className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="badge" style={{ minWidth: 18, justifyContent: "center" }}>{index + 1}</span>
              <strong>{provider.label}</strong>
              {provider.supportsVision ? <span className="badge">vision</span> : null}
              <span className="muted">{provider.model}</span>
              <span className="flex items-center gap-1" style={{ color: tone }}>
                <span
                  aria-hidden="true"
                  style={{ width: 6, height: 6, borderRadius: 999, background: tone, display: "inline-block" }}
                />
                {provider.needsAction
                  ? provider.restartReason ?? "needs action"
                  : waitUntil && waitUntil > now
                    ? `${provider.restartReason ? `${provider.restartReason} · ` : "resting "}until ${formatRestartClock(waitUntil, now)} (${formatCountdown(waitUntil, now)})`
                    : provider.demoted
                      ? `last in line · ${provider.strikes} errors in a row`
                      : "ready"}
              </span>
              {provider.lastError && (waiting || provider.demoted || provider.strikes > 0) ? (
                <span className="muted truncate" style={{ maxWidth: 320 }} title={provider.lastError}>
                  · {provider.lastError}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>

      {Object.keys(status.sidelined ?? {}).length ? (
        <ul className="mt-2 space-y-1 border-t pt-2 text-[11px] muted" style={{ borderColor: "var(--border)" }}>
          {Object.entries(status.sidelined).map(([id, why]) => (
            <li key={id}>
              <strong style={{ color: "var(--fg)" }}>{id}</strong> sits out — {why}
            </li>
          ))}
        </ul>
      ) : null}

      {probes ? (
        <ul className="mt-2 space-y-1 border-t pt-2" style={{ borderColor: "var(--border)" }}>
          {probes.map((item) => (
            <li key={item.id} className="text-[11px] leading-relaxed">
              <span style={{ color: item.ok ? "var(--success)" : "var(--danger)" }}>
                {item.ok ? "answered" : "failed"}
              </span>{" "}
              <strong>{item.label}</strong> <span className="muted">{item.model}</span>
              {item.error ? <span className="muted"> — {item.error}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}

      <p className="mt-2 text-[11px] leading-relaxed muted">
        Ordered automatically by live results — whichever provider answered most recently without errors
        leads, fresh keys are tried before failing ones, and rate-limited providers rest until reset.
        Add another free key ({missing.slice(0, 3).map((id) => `${id.toUpperCase()}_API_KEY`).join(", ")}
        {missing.length > 3 ? "…" : ""}) in Vercel to widen the list — no code change needed.
      </p>
    </div>
  );
}
