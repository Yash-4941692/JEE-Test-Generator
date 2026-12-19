import {
  attachDisplayPunctuation,
  collapseOverEscaped,
  recoverJsonControlEscapes,
  wrapStrayMath,
} from "./math-segments";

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
const SYMBOLS = "°∘×÷≤≥≠≈±·∙∞√∑∫∂∇→←↔⇒⇐∈∉⊂⊃∪∩∴∼∝∠⊥∥⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺";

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
  "⁰": "^{0}",
  "¹": "^{1}",
  "²": "^{2}",
  "³": "^{3}",
  "⁴": "^{4}",
  "⁵": "^{5}",
  "⁶": "^{6}",
  "⁷": "^{7}",
  "⁸": "^{8}",
  "⁹": "^{9}",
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

const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺";
const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁻": "-",
  "⁺": "+",
};

function toLatex(run: string): string {
  let out = "";
  for (let i = 0; i < run.length; i++) {
    const char = run[i];
    const next = run[i + 1] ?? "";
    // A superscript run stays one exponent: ⁻¹ → ^{-1}, ² → ^{2}.
    if (SUPERSCRIPTS.includes(char)) {
      let exponent = "";
      while (i < run.length && SUPERSCRIPTS.includes(run[i])) {
        exponent += SUPERSCRIPT_DIGITS[run[i]];
        i += 1;
      }
      i -= 1;
      out += `^{${exponent}}`;
      continue;
    }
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
/** A chunk of prose that can sit inside a formula ("10⁶", "2", "m/s"). */
function isFormulaToken(chunk: string): boolean {
  if (!chunk || chunk.length > 8) return false;
  if (![...chunk].every((char) => isMathChar(char))) return false;
  return /[0-9]/.test(chunk) || [...chunk].some(isMathSymbol);
}

function expandRight(text: string, end: number): number {
  if (text[end] !== " ") return end;
  let cursor = end + 1;
  while (cursor < text.length && text[cursor] !== " ") cursor += 1;
  return isFormulaToken(text.slice(end + 1, cursor)) ? cursor : end;
}

/** Drops a leading bracket the formula never closes, e.g. the "(" in "(≤ 2". */
function trimLeadingBrackets(body: string): string {
  let out = body;
  for (const [open, close] of [
    ["(", ")"],
    ["[", "]"],
  ] as const) {
    while (out.startsWith(open) && out.split(open).length > out.split(close).length) {
      out = out.slice(1);
    }
  }
  return out;
}

/**
 * Wraps bare Unicode maths (θ, 45°, 0∘<θ<360∘, ≤ 2 m/s²) in `$…$` so KaTeX
 * typesets it. A run may cross single spaces while its neighbours are numbers or
 * symbols, so "2:3 ≤ 1 × 10⁶" stays one formula; ordinary words stop it.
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
    const start = index;
    let end = index;
    while (end < text.length && isMathChar(text[end])) end += 1;
    // Only a run that already looks like maths may reach across a space —
    // otherwise the word "at" would pull in the "100°C" that follows it.
    const seed = /[0-9]/.test(text.slice(start, end)) || [...text.slice(start, end)].some(isMathSymbol);
    if (seed) {
      for (;;) {
        const grown = expandRight(text, end);
        if (grown === end) break;
        end = grown;
      }
    }
    const run = text.slice(start, end);
    const { body } = splitTrailing(run);
    const afterLeading = trimLeadingBrackets(body);
    const leading = body.slice(0, body.length - afterLeading.length);
    const trimmed = afterLeading.replace(/[.,:;!?]+$/, "");
    const trailing = run.slice(leading.length + trimmed.length);
    const hasSymbol = [...trimmed].some(isMathSymbol);
    const isPlainNumber = /^[\d.,]+$/.test(trimmed);
    if (trimmed && hasSymbol && !isPlainNumber) {
      out += `${leading}$${toLatex(trimmed)}$${trailing}`;
    } else {
      out += run;
    }
    index = end;
  }
  return out;
}

/**
 * A model can emit an alignment block without the `$$` around it
 * ("Substituting: \\begin{aligned} … \\end{aligned}"), which then prints as raw
 * LaTeX. Environments are always maths, so wrap the whole block.
 */
const ENVIRONMENT_RE = /\\begin\{([a-zA-Z*]+)\}[\s\S]*?\\end\{\1\}/g;

function wrapEnvironments(text: string): string {
  return text.replace(ENVIRONMENT_RE, (match) => `$$${match}$$`);
}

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
  // \begin{aligned} … \end{aligned} without delimiters becomes display maths.
  let out = mapProse(text, wrapEnvironments);

  // `…` — LaTeX in backticks becomes inline maths, other code spans lose the ticks.
  out = mapProse(out, (chunk) =>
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

  // LaTeX that arrived without its `$`: "so \Delta U_{YX}=-\Delta U_{XY}" would
  // otherwise print the backslashes and the braces and swallow the subscript.
  out = mapProse(out, wrapStrayMath);

  // A stray backtick from a broken quote would otherwise print literally.
  return out.replace(/`/g, "");
}

/** Normalises a statement, option or solution for display. Safe on any input. */
export function normalizeMarkup(input: string): string {
  const text = recoverJsonControlEscapes(input ?? "");
  if (!text) return "";

  return attachDisplayPunctuation(normalizeInline(collapseOverEscaped(text)));
}
