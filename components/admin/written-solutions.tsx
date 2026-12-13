"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { MathText } from "@/components/math-text";
import { Icon } from "@/components/icons";
import { Spinner } from "@/components/ui";
import { fetchWrittenSolutions, type WrittenSolution } from "@/lib/api-client";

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
 */

const PAGE = 20;

/** Friendly names for the provider ids that appear in the database. */
const PROVIDER_LABEL: Record<string, string> = {
  gemini: "Google Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
  mistral: "Mistral",
  cerebras: "Cerebras",
  together: "Together AI",
  deepseek: "DeepSeek (China)",
  github: "GitHub Models",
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

  const counts = useMemo(() => byModel.reduce((sum, item) => sum + item.count, 0), [byModel]);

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
        Read-only. Every solution here is stored against its question and shown to students exactly as it appears
        below, rendered by the same maths engine, after it agreed with the printed answer key.
      </p>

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
                    Printed answer: <strong style={{ color: "var(--success)" }}>{row.correct_answer}</strong>
                  </p>
                  {row.solution ? (
                    <MathText text={row.solution} as="div" />
                  ) : (
                    <p className="text-xs muted">This row has no stored text.</p>
                  )}
                  <p className="mt-2 text-[11px] muted">
                    {provider ? `${provider} · ${row.model}` : "Model not recorded"} · stored {when(row.written_at)} ·{" "}
                    status {row.status}
                  </p>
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
