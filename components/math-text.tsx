import katex from "katex";
import { normalizeMarkup } from "@/lib/question-markup";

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

/**
 * Aliases KaTeX needs on top of its own command set. Keep this list minimal and
 * never point a command at itself.
 */
const KATEX_MACROS: Record<string, string> = {
  // siunitx-style unit groups in imported chemistry/physics text.
  "\\pu": "\\mathrm",
};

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

type Segment = { type: "text" | "math"; value: string; display?: boolean };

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

const MATH_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([\s\S]+?\\\))/g;

export function splitMath(input: string): Segment[] {
  const segments: Segment[] = [];
  let lastIndex = 0;
  const text = input ?? "";
  const re = new RegExp(MATH_RE.source, "g");
  let match: RegExpExecArray | null;

  while ((match = re.exec(text))) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith("$$")) {
      segments.push({ type: "math", value: raw.slice(2, -2), display: true });
    } else if (raw.startsWith("\\[")) {
      segments.push({ type: "math", value: raw.slice(2, -2), display: true });
    } else if (raw.startsWith("\\(")) {
      segments.push({ type: "math", value: raw.slice(2, -2), display: false });
    } else {
      segments.push({ type: "math", value: raw.slice(1, -1), display: false });
    }
    lastIndex = match.index + raw.length;
  }
  if (lastIndex < text.length) segments.push({ type: "text", value: text.slice(lastIndex) });
  return segments;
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
      {segments.map((segment, i) =>
        segment.type === "math" ? (
          <span
            key={i}
            className={segment.display ? "block" : undefined}
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: renderTex(segment.value, Boolean(segment.display)) }}
          />
        ) : (
          <span key={i} className="whitespace-pre-wrap">
            <Prose value={segment.value} />
          </span>
        ),
      )}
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
