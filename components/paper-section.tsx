"use client";

import { SUBJECT_ACCENT, sectionRangeLabel, type PaperSection } from "@/lib/sections";
import { Icon } from "./icons";

const SUBJECT_SURFACE: Record<string, { bg: string; fg: string }> = {
  Physics: { bg: "var(--subject-physics-bg)", fg: "var(--subject-physics-fg)" },
  Chemistry: { bg: "var(--subject-chemistry-bg)", fg: "var(--subject-chemistry-fg)" },
  Mathematics: { bg: "var(--subject-mathematics-bg)", fg: "var(--subject-mathematics-fg)" },
};

/**
 * The band that opens a section of the paper. Each subject gets its own colour,
 * letter and range, so a 75-question paper reads as three exams rather than one
 * long list — and so a question's subject is obvious before reading it.
 */
export function PaperSectionHeader<T>({ section }: { section: PaperSection<T> }) {
  const { subject, letter, items } = section;
  const accent = SUBJECT_ACCENT[subject] ?? SUBJECT_ACCENT.Physics;
  const surface = SUBJECT_SURFACE[subject] ?? SUBJECT_SURFACE.Physics;
  const marks = items.length * 4;

  return (
    <header
      id={`section-${letter}`}
      className="scroll-mt-24 overflow-hidden rounded-2xl border"
      style={{ borderColor: accent.color, backgroundColor: surface.bg }}
    >
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-lg font-black"
          style={{ backgroundColor: accent.color, color: "#ffffff" }}
          aria-hidden="true"
        >
          {letter}
        </span>
        <div className="min-w-0">
          <p
            className="text-[10px] font-bold uppercase tracking-[0.16em]"
            style={{ color: surface.fg }}
          >
            Section {letter}
          </p>
          <h2 className="text-lg font-bold leading-tight" style={{ color: "var(--fg)" }}>{subject}</h2>
        </div>
        <div className="ml-auto text-right text-[11px]">
          <p className="tabular font-semibold" style={{ color: surface.fg }}>
            {items.length} question{items.length === 1 ? "" : "s"} · {marks} marks
          </p>
          <p className="tabular" style={{ color: "var(--fg-soft)" }}>{sectionRangeLabel(section)}</p>
        </div>
      </div>
      <div style={{ height: 4, backgroundColor: accent.color }} />
    </header>
  );
}

/** A jump bar for long papers: one chip per section, coloured to match. */
export function SectionNav<T>({ sections }: { sections: PaperSection<T>[] }) {
  if (sections.length < 2) return null;
  return (
    <nav className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin sm:flex-wrap sm:overflow-visible sm:pb-0" aria-label="Paper sections">
      <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider muted">Jump to</span>
      {sections.map((section) => {
        const accent = SUBJECT_ACCENT[section.subject] ?? SUBJECT_ACCENT.Physics;
        const surface = SUBJECT_SURFACE[section.subject] ?? SUBJECT_SURFACE.Physics;
        return (
          <a
            key={section.letter}
            href={`#section-${section.letter}`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold sm:px-2 sm:py-1"
            style={{ borderColor: accent.color, color: surface.fg, backgroundColor: surface.bg }}
          >
            <span className="tabular">{section.letter}</span>
            {section.subject}
            <span className="tabular opacity-80">{section.items.length}</span>
          </a>
        );
      })}
      <a
        href={`#section-${sections[sections.length - 1].letter}`}
        className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] muted hover:underline"
      >
        Last section <Icon name="arrowRight" size={12} />
      </a>
    </nav>
  );
}
