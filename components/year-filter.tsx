"use client";

import { cn } from "@/lib/utils";
import {
  chosenYears,
  excludedYears,
  isAllYears,
  lastNYears,
  totalsForYears,
  yearRangeLabel,
  yearsLabel,
  type YearOption,
} from "@/lib/years";

/**
 * Chip picker for the exam years a paper may draw from.
 *
 * Every year that has questions is shown with its count, so "why is my paper
 * short?" is answered before generating rather than after. Years are switched on
 * and off individually — that is how a student says "keep 2026, I want to sit it
 * fresh" or "skip 2020" — with a few presets for the common cases.
 *
 * `selected === null` means every year, which is also what an empty list means
 * everywhere else in the app. The last remaining year cannot be switched off.
 */
export function YearFilter({
  options,
  selected,
  onChange,
  hidePresets,
}: {
  options: YearOption[];
  selected: number[] | null;
  onChange: (years: number[] | null) => void;
  hidePresets?: boolean;
}) {
  const all = isAllYears(selected, options);
  const active = new Set(chosenYears(selected, options));
  const totals = totalsForYears(options, selected);
  const excluded = excludedYears(options, selected);
  const everything = options.reduce((acc, o) => acc + o.total, 0);
  const lastActiveYear = active.size === 1 ? [...active][0] : null;

  if (!options.length) {
    return (
      <p className="text-xs muted">
        No published questions in these chapters yet, so there is no year to choose from.
      </p>
    );
  }

  const preset = (label: string, years: number[] | null, isActive: boolean, title?: string) => (
    <button
      key={label}
      type="button"
      onClick={() => onChange(years)}
      aria-pressed={isActive}
      title={title}
      className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors"
      style={{
        borderColor: isActive ? "var(--primary)" : "var(--border)",
        backgroundColor: isActive ? "var(--primary-soft)" : "var(--surface-2)",
        color: isActive ? "var(--primary)" : "var(--fg-soft)",
      }}
    >
      {label}
    </button>
  );

  const recent = options.filter((o) => o.year >= 2019).length;

  return (
    <div>
      {!hidePresets && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {preset("All years", null, all, `Use every year (${everything} questions)`)}
          {recent > 0 &&
            recent < options.length &&
            preset(
              "2019+",
              lastNYears(options, recent),
              !all && chosenYears(selected, options).every((y) => y >= 2019),
              "Only the years of the current JEE Main pattern",
            )}
          {options.length > 5 && preset("Last 5", lastNYears(options, 5), false)}
          {options.length > 3 && preset("Last 3", lastNYears(options, 3), false)}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const on = active.has(option.year);
          const onlyOne = on && lastActiveYear === option.year;
          return (
            <button
              key={option.year}
              type="button"
              onClick={() => {
                if (onlyOne) return;
                const next = on
                  ? chosenYears(selected, options).filter((y) => y !== option.year)
                  : [...chosenYears(selected, options), option.year].sort((a, b) => a - b);
                onChange(next.length === options.length ? null : next);
              }}
              disabled={onlyOne}
              aria-pressed={on}
              title={
                onlyOne
                  ? "A paper needs at least one year — switch another year on first, or use All years"
                  : on
                    ? `Exclude ${option.year} (${option.total} questions)`
                    : `Include ${option.year} (${option.total} questions)`
              }
              className={cn(
                "min-w-[4.25rem] rounded-xl border px-2 py-1.5 text-left transition-all",
                !on && "border-dashed",
                onlyOne && "cursor-not-allowed",
              )}
              style={{
                borderColor: on ? "var(--primary)" : "var(--border)",
                backgroundColor: on ? "var(--primary-soft)" : "var(--surface-2)",
              }}
            >
              <span
                className="block text-xs font-semibold tabular"
                style={{ color: on ? "var(--primary)" : "var(--muted)" }}
              >
                {option.year}
              </span>
              <span className="block text-[10px] tabular muted">
                {option.total} Q{option.numerical > 0 ? ` · ${option.numerical} int` : ""}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
        <span className="muted">
          <strong className="tabular" style={{ color: "var(--fg)" }}>
            {totals.total.toLocaleString("en-IN")}
          </strong>{" "}
          of {everything.toLocaleString("en-IN")} questions · {yearsLabel(options, selected)}
              {totals.total > 0 && ` · ${totals.mcq} MCQ + ${totals.numerical} integer`}
        </span>
        {excluded.length > 0 && (
          <span style={{ color: "var(--warn)" }}>
            Excluded: <span className="tabular">{yearRangeLabel(excluded)}</span>
          </span>
        )}
      </div>
    </div>
  );
}
