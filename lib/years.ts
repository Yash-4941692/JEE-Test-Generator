/**
 * The year picker: which exam years a paper or mock may draw from.
 *
 * The bank spans 2002–2026, and students care about that span for different
 * reasons — "give me only the new pattern", "keep the 2026 paper untouched so I
 * can sit it later", "2020 was a mess, skip it". So the picker is a set of years
 * they switch on and off, not a slider.
 *
 * One rule keeps the rest of the app simple: **no years selected means every
 * year**. The UI never lets the last year be switched off (there would be no
 * paper to build), and the generator treats an empty set as "no filter" rather
 * than "no questions".
 */
import type { Subject } from "./types";
import type { PoolQuestion } from "./generator";

/** One row of `chapter_year_counts`. */
export interface YearCount {
  subject: Subject;
  chapter: string;
  year: number;
  total: number;
  mcq: number;
  numerical: number;
}

/** What one year holds, for the chapters currently in scope. */
export interface YearOption {
  year: number;
  total: number;
  mcq: number;
  numerical: number;
}

export interface TypeTotals {
  total: number;
  mcq: number;
  numerical: number;
}

const ZERO: TypeTotals = { total: 0, mcq: 0, numerical: 0 };

function add(acc: TypeTotals, row: { total: number; mcq: number; numerical: number }): TypeTotals {
  acc.total += row.total;
  acc.mcq += row.mcq;
  acc.numerical += row.numerical;
  return acc;
}

/** Every year with questions in `keys` (`Subject::Chapter`), newest first. */
export function yearOptions(counts: YearCount[], keys: string[]): YearOption[] {
  const wanted = new Set(keys);
  const map = new Map<number, YearOption>();
  for (const row of counts) {
    if (!wanted.has(`${row.subject}::${row.chapter}`)) continue;
    const entry = map.get(row.year) ?? { year: row.year, total: 0, mcq: 0, numerical: 0 };
    add(entry, row);
    map.set(row.year, entry);
  }
  return [...map.values()].sort((a, b) => b.year - a.year);
}

/** The mock already has the pool in memory; read the years straight off it. */
export function yearOptionsFromPool(pool: PoolQuestion[]): YearOption[] {
  const map = new Map<number, YearOption>();
  for (const q of pool) {
    const entry = map.get(q.year) ?? { year: q.year, total: 0, mcq: 0, numerical: 0 };
    entry.total += 1;
    if (q.type === "MCQ") entry.mcq += 1;
    else entry.numerical += 1;
    map.set(q.year, entry);
  }
  return [...map.values()].sort((a, b) => b.year - a.year);
}

/** `null` / empty / every year chosen all mean the same thing: no filter. */
export function isAllYears(selected: number[] | null | undefined, options: YearOption[]): boolean {
  if (!selected || selected.length === 0) return true;
  const set = new Set(selected);
  return options.every((o) => set.has(o.year));
}

/** The years that will actually be drawn from, oldest first. */
export function chosenYears(selected: number[] | null | undefined, options: YearOption[]): number[] {
  const available = options.map((o) => o.year);
  if (!selected || selected.length === 0) return available.sort((a, b) => a - b);
  const set = new Set(selected);
  return available.filter((y) => set.has(y)).sort((a, b) => a - b);
}

/** Counts across the chosen years only. */
export function totalsForYears(
  options: YearOption[],
  selected: number[] | null | undefined,
): TypeTotals {
  const chosen = new Set(chosenYears(selected, options));
  const totals: TypeTotals = { ...ZERO };
  for (const o of options) {
    if (chosen.has(o.year)) add(totals, o);
  }
  return totals;
}

/** Switch one year on or off, starting from "all years". */
export function toggleYear(
  selected: number[] | null | undefined,
  year: number,
  options: YearOption[],
): number[] {
  const current = chosenYears(selected, options);
  return current.includes(year)
    ? current.filter((y) => y !== year)
    : [...current, year].sort((a, b) => a - b);
}

/** The newest `n` years that have questions. */
export function lastNYears(options: YearOption[], n: number): number[] {
  return options
    .slice(0, n)
    .map((o) => o.year)
    .sort((a, b) => a - b);
}

/** `2015–2026`, `2015–2018, 2022, 2024–2026` — compact, parseable at a glance. */
export function yearRangeLabel(years: number[]): string {
  if (!years.length) return "no years";
  const sorted = [...new Set(years)].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  const flush = () => {
    if (start === prev) parts.push(String(start));
    else if (prev - start === 1) parts.push(`${start}, ${prev}`);
    else parts.push(`${start}–${prev}`);
  };
  for (const year of sorted.slice(1)) {
    if (year === prev + 1) {
      prev = year;
      continue;
    }
    flush();
    start = year;
    prev = year;
  }
  flush();
  return parts.join(", ");
}

/** What the summary line says: "All 25 years" or "2019–2026 · 8 years". */
export function yearsLabel(
  options: YearOption[],
  selected: number[] | null | undefined,
): string {
  const chosen = chosenYears(selected, options);
  if (!chosen.length) return "no years";
  if (isAllYears(selected, options)) return `All ${chosen.length} years`;
  if (chosen.length === 1) return String(chosen[0]);
  return `${yearRangeLabel(chosen)} · ${chosen.length} years`;
}

/** Years that exist but are switched off — what the UI lists as excluded. */
export function excludedYears(
  options: YearOption[],
  selected: number[] | null | undefined,
): number[] {
  if (isAllYears(selected, options)) return [];
  const chosen = new Set(chosenYears(selected, options));
  return options
    .map((o) => o.year)
    .filter((y) => !chosen.has(y))
    .sort((a, b) => a - b);
}
