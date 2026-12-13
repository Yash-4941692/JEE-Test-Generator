/**
 * The site's watermark.
 *
 * Two reasons it exists: a screenshot of a question should say where it came
 * from, and a PDF that ends up in a Telegram group should name the site it was
 * taken from. It is deliberately faint enough to read straight through — the
 * text is the product, the mark is a label on it.
 *
 * Both forms cost no storage at all: the screen version is a repeating inline
 * SVG drawn by CSS (a few hundred bytes, in the stylesheet), and the print
 * version is real text, so it survives printing even when the browser has
 * "background graphics" switched off — which a background image would not.
 */

/** Shown wherever the app is: every page, every question, every diagram. */
export function SiteWatermark() {
  return <div className="site-watermark" aria-hidden="true" />;
}

const TILES = 24;

/**
 * Laid over each printed sheet. Real characters, rotated, at 6% opacity.
 * `label` is the reader's handle when we know it, so a leaked sheet is traceable.
 */
export function PrintWatermark({ label }: { label?: string | null }) {
  const text = label ? `FuxWithJEE · ${label}` : "FuxWithJEE · fuxjee.vercel.app";
  return (
    <div className="pdf-watermark" aria-hidden="true">
      {Array.from({ length: TILES }, (_, i) => (
        <span key={i}>{text}</span>
      ))}
    </div>
  );
}
