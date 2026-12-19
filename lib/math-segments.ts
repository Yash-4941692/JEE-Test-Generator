/**
 * Where maths starts and ends in a piece of text.
 *
 * The renderer and the server-side checker have to agree exactly, or a solution
 * the writer accepts as clean could still reach a student as a red KaTeX error
 * box. Both import this file.
 */

/**
 * Aliases KaTeX needs on top of its own command set. Keep this list minimal and
 * never point a command at itself.
 */
export const KATEX_MACROS: Record<string, string> = {
  // siunitx-style unit groups in imported chemistry/physics text.
  "\\pu": "\\mathrm",
};

export type MathSegment = { type: "text" | "math"; value: string; display?: boolean };

export const MATH_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([\s\S]+?\\\))/g;

const TAB_TEX_RE = /\t(?=[A-Za-z{])/g;
const INLINE_NL_TEX_RE = /(\$[^$\n]*)\n(?=(?:eq|abla|olimits|atural|cancel)\b)/g;
const MATH_NL_TEX_RE = /\n(?=(?:eq|u|abla|olimits|ot|atural|cancel)\b)/g;

/**
 * Recovers LaTeX commands whose leading backslash was decoded as a JSON control
 * character when a model emitted single-escaped `\text` (`\t` + `ext`),
 * `\times` (`\t` + `imes`), `\theta` (`\t` + `heta`), `\frac` (`\f` + `rac`),
 * `\beta` (`\b` + `eta`), `\right` (`\r` + `ight`), or `\neq` (`\n` + `eq`).
 * Also normalises triple-dollar typos (`$$x = 1$$$`) to `$$`.
 */
export function recoverJsonControlEscapes(input: string): string {
  let text = (input ?? "").replace(/\r\n/g, "\n");
  if (!text) return text;

  text = text
    .replace(/\u000c/g, "\\f")
    .replace(/\u0008/g, "\\b")
    .replace(/\r/g, "\\r")
    .replace(TAB_TEX_RE, "\\t")
    .replace(/\t/g, " ");

  text = text.replace(INLINE_NL_TEX_RE, "$1\\n");
  const re = new RegExp(MATH_RE.source, "g");
  text = text.replace(re, (match) => match.replace(MATH_NL_TEX_RE, "\\n"));
  text = text.replace(/(?<!\$)\${3}(?!\$)/g, () => "$$");
  return text;
}

export function splitMath(input: string): MathSegment[] {
  const segments: MathSegment[] = [];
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

/* ---------------------------------------------------------------------------
 * Maths that escaped its delimiters.
 *
 * Two of the free providers do this: a sentence like
 *
 *   "Internal energy is a state function, so \Delta U_{YX}=-\Delta U_{XY}"
 *
 * — correct LaTeX, no `$` around it. The renderer then prints the backslashes
 * literally and the underscore of `U_{YX}` as punctuation, so a student reads
 * "\Delta U_{YX}=-\Delta U_{XY}" in the middle of a worked solution. It is not a
 * thinking error, it is a missing pair of delimiters, and no amount of asking
 * models politely stops it happening occasionally.
 *
 * So the delimiters are supplied here instead: a run of arithmetic-looking words
 * that contains a TeX command or a braced script is one formula, and gets `$…$`
 * around it. Ordinary words end the run, which is what keeps prose prose.
 * ------------------------------------------------------------------------- */

/**
 * A word that may continue a formula the run has already started: `U` after
 * `\Delta`, `=`, `+10`, `n_{\text{gas}}RT`. Without this, "change \Delta U, which"
 * wrapped only the command and printed `Δ` followed by a stray `U`.
 */
function continuesFormula(word: string): boolean {
  const core = word.replace(/^[([]+/, "").replace(/[.,;:!?)\]}]+$/, "");
  if (!core) return false;
  if (core.length === 1 && /[A-Za-z]/.test(core)) return true;
  if (/[0-9]/.test(core)) return true;
  if (/[=<>+\-*/|_^]/.test(core)) return true;
  if (/\\[A-Za-z]/.test(core)) return true;
  return false;
}

/** A word that is part of a formula rather than a sentence. */
function isFormulaWord(word: string): boolean {
  const core = word.replace(/^[([]+/, "").replace(/[.,;:!?)\]]+$/, "");
  if (!core) return false;
  // A TeX command, or a script with its argument: \Delta, \frac{1}{2}, U_{YX}.
  if (/\\[A-Za-z]+/.test(core)) return true;
  if (/[_^]\{/.	test(core)) return true;
  if (/[_^][A-Za-z0-9]/.test(core)) return true;
  // An equation written flat: U=q+w, T=2\pi\sqrt{l/g}, x=3.
  if (/[A-Za-z0-9]/.test(core) && /[=<>]/.test(core)) return true;
  // A bare operator/number token only counts next to one of those, which the
  // grouping below enforces: on its own "2" or "=" is prose punctuation.
  return /^[0-9+\-=<>()[\]{}|/\\^_.,]+$/.test(core) && /[=<>+^_-]/.test(core);
}

/** Trailing punctuation belongs to the sentence, not to the formula. */
function splitTrailingPunct(run: string): { leading: string; body: string; trailing: string } {
  let body = run.replace(/[.,;:!?]+$/, "");
  let trailing = run.slice(body.length);
  let leading = "";
  // An unclosed bracket the run picked up on either end is prose.
  for (const [open, close] of [
    ["(", ")"],
    ["[", "]"],
  ] as const) {
    while (body.startsWith(open) && body.split(open).length > body.split(close).length) {
      body = body.slice(1);
      leading += open;
    }
    while (body.endsWith(close) && body.split(close).length > body.split(open).length) {
      body = body.slice(0, -1);
      trailing = close + trailing;
    }
  }
  return { leading, body, trailing };
}

function wrapProseChunk(chunk: string): string {
  // Cheap exit: no command, no braced script, no flat equation, nothing to do.
  if (!/\\[A-Za-z]|[_^]\{|[A-Za-z0-9][=<>]/.test(chunk)) return chunk;
  const words: Array<{ text: string; start: number; end: number; formula: boolean }> = [];
  for (const match of chunk.matchAll(/\S+/g)) {
    const start = match.index ?? 0;
    words.push({ text: match[0], start, end: start + match[0].length, formula: isFormulaWord(match[0]) });
  }
  if (!words.some((word) => word.formula)) return chunk;

  let out = "";
  let cursor = 0;
  let index = 0;
  while (index < words.length) {
    if (!words[index].formula) {
      index += 1;
      continue;
    }
    const first = index;
    while (index + 1 < words.length && words[index + 1].formula) index += 1;
    // A command pulls its argument in with it: "\Delta U", "\Delta H = 5".
    const started = /\\[A-Za-z]|[_^]\{/.test(chunk.slice(words[first].start, words[index].end));
    if (started) {
      while (index + 1 < words.length && index - first < 11 && continuesFormula(words[index + 1].text)) {
        index += 1;
      }
    }
    const last = index;
    const group = chunk.slice(words[first].start, words[last].end);
    const hasCommand = /\\[A-Za-z]|[_^]\{/.test(group);
    // "U=q+w" alone prints as plain text: wrong, but not broken-looking. It is a
    // short, unspaced equation, which prose never is, so it is worth typesetting.
    const flatEquation = !/\s/.test(group) && /[=<>]/.test(group) && /[A-Za-z0-9]/.test(group) && group.length <= 24;
    if (hasCommand || flatEquation) {
      const { leading, body, trailing } = splitTrailingPunct(group);
      if (body) {
        // An alignment block is display maths; inline `$` around it is invalid.
        const delimiter = /\\begin\{/.test(body) ? "$$" : "$";
        out += chunk.slice(cursor, words[first].start) + leading + `${delimiter}${body}${delimiter}` + trailing;
        cursor = words[last].end;
      }
    }
    index += 1;
  }
  out += chunk.slice(cursor);
  return out;
}

/** An alignment block is always maths, and always display maths. */
const ENVIRONMENT_BLOCK = /\\begin\{([a-zA-Z*]+)\}[\s\S]*?\\end\{\1\}/g;

/**
 * Environments first: `\begin{aligned} … \end{aligned}` has spaces inside it, so
 * the word scan below would split it at "a &= b" and wrap half a block. The whole
 * block is one display formula.
 */
function wrapEnvironmentsIn(chunk: string): string {
  let out = "";
  let last = 0;
  for (const match of chunk.matchAll(ENVIRONMENT_BLOCK)) {
    const index = match.index ?? 0;
    if (index > last) out += wrapProseChunk(chunk.slice(last, index));
    out += `$$${match[0]}$$`;
    last = index + match[0].length;
  }
  out += wrapProseChunk(chunk.slice(last));
  return out;
}

/** Wraps accidental LaTeX outside `$…$`. Existing maths is left untouched. */
export function wrapStrayMath(input: string): string {
  const text = input ?? "";
  if (!text) return text;
  const re = new RegExp(MATH_RE.source, "g");
  let out = "";
  let last = 0;
  for (const match of text.matchAll(re)) {
    const index = match.index ?? 0;
    if (index > last) out += wrapEnvironmentsIn(text.slice(last, index));
    out += match[0];
    last = index + match[0].length;
  }
  if (last < text.length) out += wrapEnvironmentsIn(text.slice(last));
  return out;
}

/* ---------------------------------------------------------------------------
 * Over-escaped LaTeX.
 *
 * A model that has been asked for JSON sometimes escapes its answer twice, so
 * the text that reaches the database contains `\\Delta` where `\Delta` was
 * meant. KaTeX reads `\\` as a line break, so the student sees

 *   Delta G = Delta H - T Delta S
 *
 * on two lines instead of one formula — and it looks like the site, not the
 * model, is broken. Inside an alignment block `\\` is a legitimate row break, so
 * those blocks are copied through untouched.
 * ------------------------------------------------------------------------- */

const ANY_ENVIRONMENT = new RegExp(ENVIRONMENT_BLOCK.source, "g");

export function collapseOverEscaped(input: string): string {
  const text = input ?? "";
  if (!text.includes("\\\\")) return text;
  let out = "";
  let last = 0;
  for (const match of text.matchAll(ANY_ENVIRONMENT)) {
    const index = match.index ?? 0;
    if (index > last) out += text.slice(last, index).replace(/\\{2,}/g, "\\");
    out += match[0];
    last = index + match[0].length;
  }
  out += text.slice(last).replace(/\\{2,}/g, "\\");
  return out;
}

/**
 * Display math (`$$...$$` / `\[...\]`) renders as a block element, so trailing
 * punctuation like `$$x = 5$$.` or `$$a = 0$$, where` pushes the comma or
 * period onto the start of the next line on its own. Pulls that punctuation
 * inside the display block where KaTeX typesets it at the end of the formula.
 */
export function attachDisplayPunctuation(input: string): string {
  const text = input ?? "";
  if (!text) return text;
  const re = new RegExp(MATH_RE.source, "g");
  let out = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const start = match.index;
    if (start < cursor) continue;
    out += text.slice(cursor, start);
    const raw = match[0];
    const isDisplay = raw.startsWith("$$") || raw.startsWith("\\[");
    let end = start + raw.length;
    if (isDisplay) {
      const rest = text.slice(end);
      const punctMatch = rest.match(/^[ \t]*([.,;:])(?=[ \t]*(?:\n|$|[^\d\s]))/);
      if (punctMatch) {
        const open = raw.slice(0, 2);
        const close = raw.slice(-2);
        const inner = raw.slice(2, -2);
        const trimmedInner = inner.replace(/[ \t\n]+$/, "");
        if (trimmedInner && !/[.,;:]$/.test(trimmedInner)) {
          const trailingWs = inner.slice(trimmedInner.length);
          out += `${open}${trimmedInner}${punctMatch[1]}${trailingWs}${close}`;
        } else {
          out += raw;
        }
        end += punctMatch[0].length;
        const afterPunct = text.slice(end).match(/^[ \t]+(?=\n|$)/);
        if (afterPunct) end += afterPunct[0].length;
        cursor = end;
        continue;
      }
    }
    out += raw;
    cursor = end;
  }
  out += text.slice(cursor);
  return out;
}
