/**
 * The site's watermark, in two forms.
 *
 * It appears only where a question appears — the paper, the mock, the report,
 * the answer key and the printed sheets — never on the dashboard, the syllabus
 * or the setup screens. A mark on a settings page protects nothing and just
 * makes the site look cheap.
 *
 * Storage cost is zero: the on-screen mark is a repeating inline SVG painted by
 * a CSS pseudo-element (a few hundred bytes of stylesheet), and the printed one
 * is ordinary text.
 *
 * The printed sheet needs two anchors, because the printer cuts one long DOM
 * flow into pages and an absolutely positioned mark only lands on the first of
 * them: a fixed layer the browser repaints on each sheet (`PrintWatermark`,
 * below), and a CSS mark on every printed block (`[data-pdf-block]::after` in
 * globals.css), which cannot be paginated away at all.
 *
 * The on-screen mark is deliberately *not* a DOM node. A `<div>` can be found in
 * the inspector and deleted in one keystroke; a `::after` on the question
 * container cannot — removing it means removing the question it sits on, or
 * rewriting the site's CSS. That is as far as "unremovable" honestly goes in a
 * browser: anyone who owns the machine can photograph the screen. The printed
 * copy carries the reader's name so a leaked file still points at its source.
 */

export const WATERMARK_TEXT = "Fux your JEE · fuxjee.vercel.app";

const TILES = 24;

/**
 * Laid over each printed sheet as real rotated characters, so it survives
 * printing with "Background graphics" switched off — a background image does
 * not. `label` is the reader's handle, so a leaked sheet is traceable. The
 * per-block mark in globals.css reads the same label from a CSS variable.
 */
export function PrintWatermark({ label }: { label?: string | null }) {
  const text = label ? `Fux your JEE · ${label}` : WATERMARK_TEXT;
  return (
    <div className="pdf-watermark" aria-hidden="true">
      {Array.from({ length: TILES }, (_, i) => (
        <span key={i}>{text}</span>
      ))}
    </div>
  );
}

/**
 * Owners read their own site: when this class is on `<html>`, every mark
 * disappears, including on the printed sheets.
 */
export const OWNER_CLASS = "wm-off";

/** The class that paints a mark over a block. */
export const WATERMARK_CLASS = "wm";
