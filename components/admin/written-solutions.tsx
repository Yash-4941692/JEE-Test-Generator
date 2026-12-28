"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MathText } from "@/components/math-text";
import { isBonusAnswer } from "@/lib/scoring";
import { Icon } from "@/components/icons";
import { Spinner } from "@/components/ui";
import {
  PipelineBusyError,
  fetchGeminiCondenseCount,
  fetchWrittenSolutions,
  rewriteWrittenSolution,
  runGeminiCondense,
  type WrittenSolution,
} from "@/lib/api-client";
import { formatCountdown, formatRestartClock } from "@/lib/ai/restart";

/**
 * The written bank, readable.
 *
 * A student meets a solution only after answering its question — correct for
 * them, and no way at all for the owner to see how the four providers write. So
 * this lists what has actually been stored, newest first, and says for each one
 * which provider and model wrote it and when. Clicking a row opens the solution
 * exactly as a student would see it, rendered by the same KaTeX component.
 *
 * Rows written before provenance existed say so instead of guessing: a blank
 * model is "before this was recorded", not "unknown model".
 *
 * A row can also be re-set: the typesetting is a model's job and models get it
 * wrong, so each row carries "improve formatting" with a box for what should
 * change — the owner's own words reach the prompt. The content is protected by
 * the server, which only accepts a rewrite whose digits all survived.
 */

const PAGE = 20;

/** Friendly names for the provider ids that appear in the database. */
const PROVIDER_LABEL: Record<string, string> = {
  arena: "Arena API",
  gemini: "Google Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
  mistral: "Mistral",
  cerebras: "Cerebras",
  together: "Together AI",
  deepseek: "DeepSeek (China)",
  github: "GitHub Models",
  nvidia: "NVIDIA NIM",
  cohere: "Cohere",
  requesty: "Requesty",
  ovhcloud: "OVHcloud AI",
  pollinations: "Pollinations AI",
  sambanova: "SambaNova",
  cloudflare: "Cloudflare Workers AI",
  manual: "Edited by hand",
};

function when(value: string | null): string {
  if (!value) return "before this was recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "before this was recorded";
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function WrittenSolutions() {
  const [rows, setRows] = useState<WrittenSolution[]>([]);
  const [byModel, setByModel] = useState<Array<{ model: string; provider: string | null; count: number }>>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [model, setModel] = useState("");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  /** Which row is mid-rewrite, and the note the owner typed for it. */
  const [rewriting, setRewriting] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [verboseGemini, setVerboseGemini] = useState<number | null>(null);
  const [cleanupDetail, setCleanupDetail] = useState<{ gemini: number; diagram: number } | null>(null);
  const [condensing, setCondensing] = useState(false);
  const [condenseNote, setCondenseNote] = useState<string | null>(null);
  const condenseRef = useRef(false);

  // Typing should not fire a request per keystroke: the bank is 6,000 rows and
  // every one of those is a database round trip.
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      setLoading(true);
      try {
        const page = await fetchWrittenSolutions({ q: debounced, model, limit: PAGE, offset: nextOffset });
        setRows((current) => (append ? [...current, ...page.rows] : page.rows));
        setByModel(page.byModel);
        setTotal(page.total);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not read the written solutions.");
      } finally {
        setLoading(false);
      }
    },
    [debounced, model],
  );

  useEffect(() => {
    setOffset(0);
    setOpen(null);
    void load(0, false);
  }, [load]);

  useEffect(() => {
    let active = true;
    void fetchGeminiCondenseCount()
      .then((counts) => {
        if (!active) return;
        setVerboseGemini(counts.remaining);
        setCleanupDetail({ gemini: counts.geminiRemaining, diagram: counts.diagramRemaining });
      })
      .catch(() => {
        /* non-fatal */
      });
    return () => {
      active = false;
      condenseRef.current = false;
    };
  }, []);

  const counts = useMemo(() => byModel.reduce((sum, item) => sum + item.count, 0), [byModel]);

  const toggleCondense = useCallback(async () => {
    if (condenseRef.current) {
      condenseRef.current = false;
      setCondensing(false);
      setCondenseNote("Stopped.");
      return;
    }
    condenseRef.current = true;
    setCondensing(true);
    setCondenseNote(null);
    let totalShortened = 0;
    try {
      for (let round = 0; round < 150 && condenseRef.current; round += 1) {
        const result = await runGeminiCondense(4);
        totalShortened += result.condensed;
        setVerboseGemini(result.remaining);
        setCleanupDetail({ gemini: result.geminiRemaining, diagram: result.diagramRemaining });
        setCondenseNote(
          result.remaining > 0
            ? `Updated ${totalShortened} so far · ${result.remaining} left…`
            : `All done (${totalShortened} updated).`,
        );
        if (result.remaining === 0 || result.processed === 0) break;
      }
      await load(0, false);
    } catch (e) {
      if (e instanceof PipelineBusyError && e.restart) {
        const targetAt =
          (cleanupDetail?.diagram ? e.restart.visionRestartAt : null) ??
          e.restart.restartAt ??
          e.restart.visionRestartAt;
        if (targetAt) {
          const at = formatRestartClock(targetAt);
          const wait = formatCountdown(targetAt);
          setCondenseNote(`Paused on rate limit — restart at ${at} (in ${wait}).`);
        } else {
          setCondenseNote(e.message);
        }
      } else {
        setCondenseNote(e instanceof Error ? e.message : "Could not clean up solutions.");
      }
    } finally {
      condenseRef.current = false;
      setCondensing(false);
    }
  }, [load]);

  const rewrite = useCallback(async (id: string) => {
    setRewriting(id);
    setMessages((current) => ({ ...current, [id]: "" }));
    try {
      const result = await rewriteWrittenSolution(id, notes[id] ?? "");
      setRows((current) => current.map((row) => (row.id === id ? result.row : row)));
      setMessages((current) => ({ ...current, [id]: result.note }));
      setNotes((current) => ({ ...current, [id]: "" }));
    } catch (e) {
      setMessages((current) => ({
        ...current,
        [id]: e instanceof Error ? e.message : "Could not rewrite this solution.",
      }));
    } finally {
      setRewriting(null);
    }
  }, [notes]);

  return (
    <section className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          <Icon name="book" size={14} /> Written solutions
          <span className="badge">{total.toLocaleString("en-IN")} stored</span>
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            className="input w-48"
            placeholder="Question id, chapter…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select className="select w-56" value={model} onChange={(event) => setModel(event.target.value)}>
            <option value="">Every model</option>
            {byModel.map((item) => (
              <option key={`${item.provider ?? "?"}:${item.model}`} value={item.model === "(before this was recorded)" ? "" : item.model}>
                {PROVIDER_LABEL[item.provider ?? ""] ?? item.provider ?? "Unknown"} · {item.model} ({item.count})
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed muted">
        Every solution here is stored against its question and shown to students exactly as it appears below,
        rendered by the same maths engine, after it agreed with the printed answer key. “Improve formatting” sends
        one back to a provider to be re-set — same numbers, same answer — when the typesetting is wrong.
      </p>

      {(verboseGemini !== null && verboseGemini > 0) || condenseNote ? (
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
          style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-2)" }}
        >
          <div>
            <span className="font-semibold">
              {verboseGemini && verboseGemini > 0
                ? `${verboseGemini} stored solution${verboseGemini === 1 ? "" : "s"} need cleanup (${[
                    cleanupDetail?.diagram ? `${cleanupDetail.diagram} diagram blind-solved` : "",
                    cleanupDetail?.gemini ? `${cleanupDetail.gemini} Gemini` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "pending"})`
                : "Stored Gemini & diagram solutions are clean"}
            </span>
            {condenseNote ? <span className="ml-2 text-[11px] muted">{condenseNote}</span> : null}
          </div>
          {verboseGemini && verboseGemini > 0 ? (
            <button
              type="button"
              className={condensing ? "btn btn-danger btn-sm" : "btn btn-secondary btn-sm"}
              onClick={() => void toggleCondense()}
            >
              {condensing ? <Spinner size={13} /> : <Icon name="sparkles" size={13} />}
              {condensing ? "Stop" : "Re-solve diagrams & clean up"}
            </button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="mt-3 text-xs" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      ) : null}

      {loading && !rows.length ? (
        <p className="mt-3 flex items-center gap-2 text-xs muted">
          <Spinner size={14} /> Reading the bank…
        </p>
      ) : null}

      {!loading && !rows.length ? (
        <p className="mt-3 text-xs muted">
          Nothing written yet{debounced || model ? " for that filter" : ""}. Run the pipeline above — or press
          “Show step-by-step solution” on any question — and it appears here.
        </p>
      ) : null}

      <ul className="mt-3 space-y-2">
        {rows.map((row) => {
          const isOpen = open === row.id;
          const provider = row.provider ? (PROVIDER_LABEL[row.provider] ?? row.provider) : null;
          return (
            <li key={row.id} className="rounded-lg border" style={{ borderColor: "var(--border)" }}>
              <button
                className="flex w-full flex-wrap items-center gap-2 p-2.5 text-left text-xs"
                onClick={() => setOpen(isOpen ? null : row.id)}
                aria-expanded={isOpen}
              >
                <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={13} />
                <span className="badge">{row.id}</span>
                <span className="muted">
                  {row.subject} · {row.chapter} · {row.year}
                </span>
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  <span
                    className="badge"
                    title={provider ? `Written by ${provider} · ${row.model}` : "No model recorded for this one"}
                  >
                    {provider ? `${provider} · ${row.model}` : "no model recorded"}
                  </span>
                  <span className="muted">{when(row.written_at)}</span>
                </span>
              </button>

              {isOpen ? (
                <div className="border-t p-3 text-sm leading-relaxed" style={{ borderColor: "var(--border)" }}>
                  <p className="mb-2 text-xs muted">
                    <strong style={{ color: "var(--fg)" }}>{row.question}</strong>
                  </p>
                  {Object.keys(row.options ?? {}).length ? (
                    <ul className="mb-2 space-y-0.5 text-xs muted">
                      {Object.entries(row.options).map(([key, value]) => (
                        <li key={key}>
                          <strong style={{ color: "var(--fg)" }}>{key}</strong> — <MathText text={value} />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="mb-2 text-xs">
                    {isBonusAnswer(row.correct_answer) ? (
                      <>
                        Answer key: <strong style={{ color: "var(--warn)" }}>Bonus</strong> — the paper withdrew this
                        question, so there is no answer to check the solution against.
                      </>
                    ) : (
                      <>
                        Printed answer: <strong style={{ color: "var(--success)" }}>{row.correct_answer}</strong>
                      </>
                    )}
                  </p>
                  {row.solution ? (
                    <MathText text={row.solution} as="div" className="ai-solution-body" />
                  ) : (
                    <p className="text-xs muted">This row has no stored text.</p>
                  )}
                  <p className="mt-2 text-[11px] muted">
                    {provider ? `${provider} · ${row.model}` : "Model not recorded"} · stored {when(row.written_at)} ·{" "}
                    status {row.status}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t pt-2" style={{ borderColor: "var(--border)" }}>
                    <input
                      className="input w-64"
                      placeholder="What should change? (optional)"
                      value={notes[row.id] ?? ""}
                      disabled={rewriting === row.id}
                      onChange={(event) =>
                        setNotes((current) => ({ ...current, [row.id]: event.target.value }))
                      }
                    />
                    <button
                      className="btn btn-sm"
                      disabled={rewriting !== null || row.status === "official"}
                      title={
                        row.status === "official"
                          ? "The official solution is not rewritten"
                          : "Ask a provider to re-set this solution: same numbers, same answer, better typesetting"
                      }
                      onClick={() => void rewrite(row.id)}
                    >
                      {rewriting === row.id ? <Spinner size={13} /> : <Icon name="sparkles" size={13} />}
                      Improve formatting
                    </button>
                    {rewriting === row.id ? <span className="text-[11px] muted">asking a provider…</span> : null}
                  </div>
                  {messages[row.id] ? (
                    <p className="mt-1 text-[11px] muted">{messages[row.id]}</p>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {rows.length < total ? (
        <button
          className="btn btn-sm mt-3"
          disabled={loading}
          onClick={() => {
            const next = offset + PAGE;
            setOffset(next);
            void load(next, true);
          }}
        >
          {loading ? <Spinner size={13} /> : <Icon name="chevronDown" size={13} />}
          Load more ({rows.length} of {total.toLocaleString("en-IN")})
        </button>
      ) : null}

      {counts > 0 && !loading ? (
        <p className="mt-2 text-[11px] muted">
          Split by model:{" "}
          {byModel.map((item, index) => (
            <span key={`${item.model}-${index}`}>
              {index > 0 ? " · " : ""}
              {item.model} {item.count}
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}
