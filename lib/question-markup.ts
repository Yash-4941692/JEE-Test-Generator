/**
 * Cleans up the way imported questions are actually written before they reach
 * the screen.
 *
 * Transcriptions arrive in a mix of conventions: LaTeX wrapped in backticks
 * (`` `\vec{P} \times \vec{Q}` ``), markdown italics around a symbol (`*θ*`),
 * plain Unicode maths (0∘<θ<360∘, 45°), and sometimes all three in one sentence.
 * KaTeX only understands `$…$` / `\(…\)`, so without this pass the raw backticks
 * and asterisks showed up on the page and the formula sat there un-typeset.
 *
 * This is display-only: nothing stored in the database is rewritten.
 */

/** Same delimiters `MathText` renders. Existing maths is passed through untouched. */
const MATH_SPAN_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([\s\S]+?\\\))/g;

const GREEK = "αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ";
const SYMBOLS = "°∘×÷≤≥≠≈±·∙∞√∑∫∂∇→←↔⇒⇐∈∉⊂⊃∪∩∴∼∝∠⊥∥";

const UNICODE_TO_LATEX: Record<string, string> = {
  "°": "^{\\circ}",
  "∘": "^{\\circ}",
  "×": "\\times ",
  "÷": "\\div ",
  "≤": "\\le ",
  "≥": "\\ge ",
  "≠": "\\ne ",
  "≈": "\\approx ",
  "±": "\\pm ",
  "·": "\\cdot ",
  "∙": "\\cdot ",
  "∞": "\\infty ",
  "√": "\\surd ",
  "∑": "\\sum ",
  "∫": "\\int ",
  "∂": "\\partial ",
  "∇": "\\nabla ",
  "→": "\\to ",
  "←": "\\leftarrow ",
  "↔": "\\leftrightarrow ",
  "⇒": "\\Rightarrow ",
  "⇐": "\\Leftarrow ",
  "∈": "\\in ",
  "∉": "\\notin ",
  "⊂": "\\subset ",
  "⊃": "\\supset ",
  "∪": "\\cup ",
  "∩": "\\cap ",
  "∴": "\\therefore ",
  "∼": "\\sim ",
  "∝": "\\propto ",
  "∠": "\\angle ",
  "⊥": "\\perp ",
  "∥": "\\parallel ",
  α: "\\alpha ",
  β: "\\beta ",
  γ: "\\gamma ",
  δ: "\\delta ",
  ε: "\\epsilon ",
  ζ: "\\zeta ",
  η: "\\eta ",
  θ: "\\theta ",
  ι: "\\iota ",
  κ: "\\kappa ",
  λ: "\\lambda ",
  μ: "\\mu ",
  ν: "\\nu ",
  ξ: "\\xi ",
  π: "\\pi ",
  ρ: "\\rho ",
  σ: "\\sigma ",
  τ: "\\tau ",
  υ: "\\upsilon ",
  φ: "\\phi ",
  χ: "\\chi ",
  ψ: "\\psi ",
  ω: "\\omega ",
  Γ: "\\Gamma ",
  Δ: "\\Delta ",
  Θ: "\\Theta ",
  Λ: "\\Lambda ",
  Ξ: "\\Xi ",
  Π: "\\Pi ",
  Σ: "\\Sigma ",
  Φ: "\\Phi ",
  Ψ: "\\Psi ",
  Ω: "\\Omega ",
  "¹": "^{1}",
  "²": "^{2}",
  "³": "^{3}",
};

const PUNCTUATION = "+-/=<>{}[]|,^%:;.!?()\\";

function isAsciiMathChar(char: string): boolean {
  return /[0-9A-Za-z]/.test(char) || PUNCTUATION.includes(char);
}

function isMathChar(char: string): boolean {
  return isAsciiMathChar(char) || GREEK.includes(char) || SYMBOLS.includes(char);
}

function isMathSymbol(char: string): boolean {
  return GREEK.includes(char) || SYMBOLS.includes(char);
}

/** True when the text already is LaTeX rather than prose. */
export function looksLikeLatex(value: string): boolean {
  return /\\[a-zA-Z]+|[\^_{}]/.test(value);
}

function toLatex(run: string): string {
  let out = "";
  for (let i = 0; i < run.length; i++) {
    const char = run[i];
    const next = run[i + 1] ?? "";
    // 100°C / 45°F: the unit stays upright instead of turning into an italic C.
    if ((char === "°" || char === "∘") && /[A-Za-z]/.test(next)) {
      out += `^{\\circ}\\mathrm{${next}}`;
      i += 1;
      continue;
    }
    out += UNICODE_TO_LATEX[char] ?? char;
  }
  return out.trim();
}

/** Drops closing brackets/periods that belong to the sentence, not the formula. */
function splitTrailing(run: string): { body: string; trailing: string } {
  let body = run.replace(/[.,:;!?]+$/, "");
  for (const [open, close] of [
    ["(", ")"],
    ["[", "]"],
  ] as const) {
    for (;;) {
      if (!body.endsWith(close)) break;
      const opens = body.split(open).length - 1;
      const closes = body.split(close).length - 1;
      if (closes <= opens) break;
      body = body.slice(0, -1);
    }
  }
  return { body, trailing: run.slice(body.length) };
}

/**
 * Wraps bare Unicode maths (θ, 45°, 0∘<θ<360∘) in `$…$` so KaTeX typesets it.
 * Runs stop at whitespace, so ordinary words are never swallowed.
 */
function mathifyUnicodeRuns(text: string): string {
  let out = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (!isMathChar(char)) {
      out += char;
      index += 1;
      continue;
    }
    let end = index;
    while (end < text.length && isMathChar(text[end])) end += 1;
    const run = text.slice(index, end);
    const { body, trailing } = splitTrailing(run);
    const hasSymbol = [...body].some(isMathSymbol);
    const isPlainNumber = /^[\d.,]+$/.test(body);
    if (body && hasSymbol && !isPlainNumber) out += `$${toLatex(body)}$${trailing}`;
    else out += run;
    index = end;
  }
  return out;
}

/** Applies `fn` to the prose between existing maths spans, never inside one. */
function mapProse(text: string, fn: (chunk: string) => string): string {
  const re = new RegExp(MATH_SPAN_RE.source, "g");
  let out = "";
  let last = 0;
  for (const match of text.matchAll(re)) {
    const index = match.index ?? 0;
    if (index > last) out += fn(text.slice(last, index));
    out += match[0];
    last = index + match[0].length;
  }
  if (last < text.length) out += fn(text.slice(last));
  return out;
}

function normalizeInline(text: string): string {
  // `…` — LaTeX in backticks becomes inline maths, other code spans lose the ticks.
  let out = mapProse(text, (chunk) =>
    chunk.replace(/`([^`\n]+)`/g, (_match, inner: string) => {
      const body = inner.trim();
      if (!body) return "";
      return looksLikeLatex(body) ? `$${body}$` : body;
    }),
  );

  // *θ* — asterisks around a formula are dropped so the symbol can be grouped
  // with its neighbours ("(0∘<*θ*<360∘)" becomes one formula). Word emphasis is
  // left alone for <em>.
  out = mapProse(out, (chunk) =>
    chunk.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, (whole, lead: string, inner: string) => {
      const body = inner.trim();
      if (!body) return whole;
      if (looksLikeLatex(body)) return `${lead}$${body}$`;
      if ([...body].some(isMathSymbol)) return `${lead}${body}`;
      return whole;
    }),
  );

  out = mapProse(out, mathifyUnicodeRuns);

  // A stray backtick from a broken quote would otherwise print literally.
  return out.replace(/`/g, "");
}

/** Normalises a statement, option or solution for display. Safe on any input. */
export function normalizeMarkup(input: string): string {
  const text = input ?? "";
  if (!text) return "";

  return normalizeInline(text);
}
