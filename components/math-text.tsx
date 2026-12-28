import katex from "katex";
import { KATEX_MACROS, splitMath } from "@/lib/math-segments";
import { normalizeMarkup } from "@/lib/question-markup";

export { splitMath };

const cache = new Map<string, string>();

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * A solution or statement should never show a broken-image frame. Diagrams are
 * attached to the question itself, so image syntax inside text is dropped rather
 * than rendered as a missing picture.
 */
const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/g;
const INCLUDEGRAPHICS_RE = /\\includegraphics(\[[^\]]*\])?\{[^}]*\}/g;
const HTML_IMAGE_RE = /<img\b[^>]*>/gi;

export function sanitizeForDisplay(input: string): string {
  return (input ?? "").replace(HTML_IMAGE_RE, "").replace(MARKDOWN_IMAGE_RE, "").replace(INCLUDEGRAPHICS_RE, "");
}

function renderTex(tex: string, display: boolean): string {
  const key = `${display ? "D" : "I"}:${tex}`;
  const cached = cache.get(key);
  if (cached) return cached;
  let html: string;
  try {
    html = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: false,
      trust: false,
      output: "html",
      // Only aliases that KaTeX does not already have. A macro whose body is its
      // own name (as `\vec` once was here) expands forever: KaTeX throws "Too
      // many expansions", every formula containing it fell back to raw TeX, and
      // students saw `\vec{A}` in monospace instead of a vector.
      macros: KATEX_MACROS,
    });
    // With throwOnError off, KaTeX prints its own parser message in red where the
    // formula should be. Reading "KaTeX parse error" inside a worked solution looks
    // like the site is broken, so fall back to the source text instead.
    if (html.includes("katex-error")) html = `<code>${escapeHtml(tex)}</code>`;
  } catch {
    // A macro list is the usual suspect when a formula that KaTeX supports still
    // fails, so try once more with the plain command set before giving up.
    try {
      html = katex.renderToString(tex, {
        displayMode: display,
        throwOnError: false,
        strict: false,
        trust: false,
        output: "html",
      });
      if (html.includes("katex-error")) html = `<code>${escapeHtml(tex)}</code>`;
    } catch {
      html = `<code>${escapeHtml(tex)}</code>`;
    }
  }
  cache.set(key, html);
  return html;
}

/**
 * `**text**` is printed bold and `*text*` italic. Imported questions keep the
 * emphasis the original paper used ("which is **not** a meaningful quantity"),
 * and without this the asterisks showed up literally. Anything that was really
 * a formula has already been turned into `$…$` by `normalizeMarkup`.
 */
const EMPHASIS_RE = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;

function Prose({ value }: { value: string }) {
  if (!value.includes("*")) return <>{value}</>;

  const nodes: Array<string | React.ReactElement> = [];
  let last = 0;
  for (const match of value.matchAll(EMPHASIS_RE)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(value.slice(last, start));
    const token = match[0];
    nodes.push(
      token.startsWith("**") ? (
        <strong key={start}>{token.slice(2, -2)}</strong>
      ) : (
        <em key={start}>{token.slice(1, -1)}</em>
      ),
    );
    last = start + token.length;
  }
  if (last < value.length) nodes.push(value.slice(last));
  return <>{nodes}</>;
}

/**
 * Renders mixed prose + LaTeX. Supports $...$, $$...$$, \(...\), \[...\].
 * Also supports bare chemistry arrows and keeps newlines.
 */
export function MathText({
  text,
  className,
  as = "span",
}: {
  text: string;
  className?: string;
  as?: "span" | "div" | "p";
}) {
  const segments = splitMath(normalizeMarkup(sanitizeForDisplay(text)));
  const Tag = as;

  return (
    <Tag className={className ? `math-text ${className}` : "math-text"}>
      {segments.map((segment, i) => {
        if (segment.type === "math") {
          return (
            <span
              key={i}
              className={segment.display ? "block" : undefined}
              suppressHydrationWarning
              dangerouslySetInnerHTML={{ __html: renderTex(segment.value, Boolean(segment.display)) }}
            />
          );
        }

        const prevIsDisplay = i > 0 && segments[i - 1]?.type === "math" && Boolean(segments[i - 1]?.display);
        const nextIsDisplay =
          i + 1 < segments.length && segments[i + 1]?.type === "math" && Boolean(segments[i + 1]?.display);

        let value = segment.value;
        if (prevIsDisplay) value = value.replace(/^[ \t]*(?:\r?\n)+/, "");
        if (nextIsDisplay) value = value.replace(/(?:\r?\n)+[ \t]*$/, "");
        if ((prevIsDisplay || nextIsDisplay) && !value.trim()) return null;

        return (
          <span key={i} className="whitespace-pre-wrap">
            <Prose value={value} />
          </span>
        );
      })}
    </Tag>
  );
}

export function Tex({ tex, display = false, className }: { tex: string; display?: boolean; className?: string }) {
  return (
    <span
      className={className}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: renderTex(tex, display) }}
    />
  );
}
