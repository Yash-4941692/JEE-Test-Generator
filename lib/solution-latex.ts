import katex from "katex";
import {
  attachDisplayPunctuation,
  KATEX_MACROS,
  collapseOverEscaped,
  recoverJsonControlEscapes,
  splitMath,
  wrapStrayMath,
} from "./math-segments";

const GARBLE_CHECKS: Array<[RegExp, string]> = [
  [/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ufffd]/, "corrupted control character"],
  [/[\u0400-\u04ff\u0600-\u06ff\u10a0-\u10ff\u4e00-\u9fff\uac00-\ud7af]/, "unexpected non-English script"],
  [/\u0395/, "corrupted unit character"],
  [/(?:^|[^\\a-zA-Z])(?:ext|extrm|extbf)\{/, "corrupted \\text command"],
  [/\\tau\\tau/, "corrupted constant notation"],
  [/\\times\s*\\times/, "repeated \\times"],
  [/\\neq\s*\\neq/, "repeated \\neq"],
  [/(?:^|[^\\a-zA-Z])(?:Omegamathrm|,Omega\b|,mathrm\{)/, "corrupted \\Omega or \\mathrm"],
];

export function solutionGarbleProblem(text: string): string | null {
  for (const [re, reason] of GARBLE_CHECKS) {
    if (re.test(text)) return reason;
  }
  return null;
}

/**
 * Structural checks on solution LaTeX.
 *
 * A solution is shown to students in the middle of their revision, so a broken
 * formula is worse than a withheld solution: it reads as "the site is broken".
 * Everything a model might slip in that KaTeX cannot render — or that would try
 * to pull in an image — is caught here before the text reaches the browser.
 */
const RAW_LATEX_IN_TEXT_RE =
  /\\(?:frac|dfrac|tfrac|binom|sum|int|prod|sqrt|cdot|times|Rightarrow|rightarrow|implies|left|right|begin|end|theta|alpha|beta|gamma|Delta|Sigma|pi|infty|le|ge|neq|approx|mathrm|text)\b|\\;|\\\(|\\\)|\\\[|\\\]|[_^]\{/;

const MARKDOWN_ITALIC_RE = /(?:^|[\s(])\*[A-Za-z][A-Za-z0-9]{0,12}\*(?:[\s.,;:!?)]|$)/;

export function latexProblem(text: string): string | null {
  if (!text || text.trim().length < 20) return "empty";
  if (/```/.test(text)) return "code fence";
  if (/\\begin\{align\*?\}/.test(text)) return "\\begin{align} is not supported by KaTeX";
  if (/\\ce\{/.test(text)) return "\\ce is not supported by KaTeX";
  if (/\\(?:tag|label)\{/.test(text)) return "\\tag/\\label are not supported by KaTeX";
  if (/(^|\n)\s*#{1,6}\s/.test(text)) return "markdown heading";
  if (/\*\*/.test(text)) return "markdown bold";
  if (/(?<!\$)\${3}(?!\$)/.test(text)) return "triple $ delimiter";

  const garble = solutionGarbleProblem(text);
  if (garble) return garble;

  // No pictures: diagrams belong to the question, and a solution that points at
  // an image we do not have shows a broken-image frame instead of working.
  if (/!\[[^\]]*\]\(/.test(text)) return "markdown image";
  if (/\\includegraphics/.test(text)) return "embedded image";
  if (/<\/?[a-zA-Z][^>]*>/.test(text)) return "HTML or image tag";

  const dollars = (text.match(/(?<!\\)\$/g) ?? []).length;
  if (dollars % 2 !== 0) return "unbalanced $ delimiters";
  if ((text.match(/\$\$/g) ?? []).length % 2 !== 0) return "unbalanced $$ delimiters";

  // Single `$...$` delimiters cannot cross newlines; an odd `$` count on any
  // line outside display `$$...$$` / `\[...\]` leaves raw LaTeX unrendered.
  const withoutDisplay = text
    .replace(/\$\$[\s\S]+?\$\$/g, "\n")
    .replace(/\\\[[\s\S]+?\\\]/g, "\n");
  for (const line of withoutDisplay.split("\n")) {
    if (((line.match(/(?<!\\)\$/g) ?? []).length) % 2 !== 0) {
      return "multi-line or unbalanced $ delimiters";
    }
  }
  return null;
}

/** Digits must survive any repair verbatim — same rule the admin formatter uses. */
export function digitSequence(text: string): string {
  return (text.match(/\d/g) ?? []).join("");
}

/**
 * The check that matters: does KaTeX actually render every formula in this text?
 *
 * `latexProblem` only rejects shapes it can recognise by pattern, which is why a
 * solution could pass that gate and still reach a student as a red "KaTeX parse
 * error" box — an unclosed brace, `\left` without `\right`, `&` outside an
 * alignment, a unit written inside maths. Rendering the same segments the
 * component renders, with `throwOnError`, catches the real thing instead of a
 * guess about it.
 */
export function katexProblem(text: string): string | null {
  for (const segment of splitMath(text ?? "")) {
    if (segment.type === "text") {
      if (RAW_LATEX_IN_TEXT_RE.test(segment.value)) {
        return "unwrapped LaTeX outside math delimiters";
      }
      if (MARKDOWN_ITALIC_RE.test(segment.value)) {
        return "markdown italics in solution text";
      }
      continue;
    }
    if (!segment.display && (segment.value.length > 240 || /\\\(|\\\)|\\\[|\\\]/.test(segment.value))) {
      return "oversized or nested inline math";
    }
    try {
      katex.renderToString(segment.value, {
        displayMode: Boolean(segment.display),
        throwOnError: true,
        strict: false,
        trust: false,
        macros: KATEX_MACROS,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `KaTeX could not render: ${message.replace(/^KaTeX parse error:\s*/, "").slice(0, 160)}`;
    }
  }
  return null;
}

/** Everything that is wrong with a solution's markup, or null when it is clean. */
export function solutionMarkupProblem(text: string): string | null {
  return latexProblem(text) ?? katexProblem(text);
}

/**
 * Checks that a worked solution is actually finished — not truncated mid-thought
 * at a bare "Therefore", ending in a trailing comma/operator, missing its final
 * concluding statement, or contradicting its own `final_answer`.
 */
export function solutionCompletenessProblem(
  text: string,
  opts?: { type?: string; finalAnswer?: string; isBonus?: boolean },
): string | null {
  const trimmed = (text ?? "").trim();
  if (trimmed.length < 20) return "empty";

  const lines = trimmed
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const lastLine = lines[lines.length - 1] ?? "";

  // 1. Dangling bare transition word / lead-in on the last line (e.g. "...\nTherefore").
  const bareLast = lastLine
    .replace(/^\$+|\$+$/g, "")
    .replace(/[.,:;\-—=]+$/, "")
    .trim();
  if (
    /^(?:therefore|hence|thus|so|consequently|finally|where|since|because|option|answer|result|the\s+(?:correct\s+)?(?:answer|option|value|ratio|result)\s*(?:is|will\s+be|equals)?|corresponds\s+to(?:\s+option)?|which\s+(?:is|gives)|we\s+(?:get|have|obtain)|gives|giving|equals)$/i.test(
      bareLast,
    )
  ) {
    return `solution ends abruptly at "${bareLast}" without stating the final answer`;
  }

  // 2. Trailing unfinished punctuation or operator at the end (either outside or just inside closing `$`).
  const withoutTrailingDollars = trimmed.replace(/\$+$/, "").trim();
  if (
    /(?:[,;:(+\-×÷=]|\\(?:implies|Rightarrow|rightarrow|to|approx|times|cdot|div))$/.test(withoutTrailingDollars) ||
    /\b(?:the\s+(?:correct\s+)?(?:answer|option|value|ratio|result)\s*(?:is|will\s+be|equals)?|corresponds\s+to\s+option|which\s+is|we\s+(?:get|have|obtain)|gives|giving|equals|equal\s+to)\s*[,:;\-—=]*$/i.test(
      withoutTrailingDollars,
    )
  ) {
    return "solution ends mid-sentence";
  }

  // 3. Must include a concluding statement at the end (not just an unfinished formula block).
  const tail = lines.slice(-2).join(" ");
  const hasConclusion =
    /\b(?:therefore|hence|thus|consequently|so|answer|option|correct|required|we\s+(?:get|have|obtain|conclude|find)|gives|yields|comparing|rounding|bonus|withdrawn)\b/i.test(
      tail,
    ) ||
    (opts?.type === "MCQ" && /(?:^|\s)\([A-D]\)\.?$/.test(lastLine));
  if (!hasConclusion) {
    return "solution is missing a concluding statement with the final answer";
  }

  // 4. Consistency between concluding line and `finalAnswer`.
  const finalAnswer = (opts?.finalAnswer ?? "").trim();
  if (finalAnswer && !opts?.isBonus) {
    if (opts?.type === "MCQ") {
      const expected = finalAnswer.toUpperCase().replace(/[^A-D]/g, "").slice(0, 1);
      const optionMatches = [...lastLine.matchAll(/\b(?:option|answer(?:\s+is)?)\s*\(?([A-D])\b\)?/gi)];
      const lastOptionMatch = optionMatches.length ? optionMatches[optionMatches.length - 1] : null;
      const namedMatch = lastOptionMatch ?? lastLine.match(/\(([A-D])\)\.?$/);
      const named = namedMatch?.[1]?.toUpperCase();
      if (expected && named && named !== expected) {
        return `concluding statement names option (${named}) which contradicts final_answer (${expected})`;
      }
    } else if (opts?.type === "NUMERICAL") {
      const clauseMatch = tail.match(/(?:therefore|hence|thus|consequently|\banswer\b|\bvalue\b)[^]*$/i);
      const clause = clauseMatch ? clauseMatch[0] : lastLine;
      if (!/\d/.test(clause)) {
        return "concluding statement for numerical question omits the numerical answer";
      }
    }
  }

  return null;
}

/**
 * The fixes that need no model at all.
 *
 * Most formatting failures are one of a handful of shapes: Markdown that leaked
 * through, `\begin{align}` (KaTeX only has `aligned`), `\tag`, `\ce`, and
 * LaTeX-style `\(…\)` delimiters the renderer would otherwise print literally.
 * Repairing them here means the writer does not have to spend a model call on
 * something a regular expression can settle, and a solution that would have been
 * withheld is simply a solution.
 */
export function cleanSolutionText(input: string): string {
  // Recover LaTeX commands whose first letter was decoded as a JSON control
  // character (`\t` -> `\text`/`\times`/`\theta`, `\f` -> `\frac`, `\b` ->
  // `\beta`/`\begin`, `\r` -> `\right`/`\rightarrow`, `\n` -> `\neq`/`\nu`)
  // and normalise stray `$$$` typos before splitting or wrapping maths.
  let text = recoverJsonControlEscapes(input).trim();
  if (!text) return text;

  // Models occasionally emit `\\nCondition` in JSON expecting a newline before
  // a prose sentence; turning `\\n` followed by a letter/whitespace/$ into `\n`
  // prevents `collapseOverEscaped` from producing an invalid `\nCondition` command.
  text = text.replace(/\\\\n(?=[A-Za-z\s$])/g, "\n");

  // Delimiters the renderer understands (and unwrap `$\(...\)$` double-delimiters).
  text = text.replace(/\$\\\(([^\n]+?)\\\)\$/g, (_m, inner: string) => `$${inner.trim()}$`);
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => `$$\n${inner.trim()}\n$$`);

  // Strip Markdown hard-break trailing single backslashes at line ends (`foo.\`).
  text = text.replace(/(?<!\\)\\[ \t]*(?=\n|$)/g, "");

  // Environments: KaTeX has aligned/gathered/cases, never align/equation.
  text = text.replace(/\\begin\{align\*?\}/g, "\\begin{aligned}");
  text = text.replace(/\\end\{align\*?\}/g, "\\end{aligned}");
  text = text.replace(/\\begin\{(?:equation\*?|displaymath|gather\*?)\}/g, "");
  text = text.replace(/\\end\{(?:equation\*?|displaymath|gather\*?)\}/g, "");
  text = text.replace(/\\(?:tag|label)\{[^}]*\}/g, "");

  // \ce{...} is mhchem, which this build of KaTeX does not carry: keep the
  // chemical formula itself and drop the command.
  text = text.replace(/\\ce\{([^{}]*)\}/g, "$1");

  // `\\Delta` (escaped twice by the model) is a line break followed by the word
  // "Delta": collapse it before anything else looks at the text.
  text = collapseOverEscaped(text);

  // Maths written without delimiters gets them here, before the text is stored:
  // otherwise the renderer prints "\Delta U_{YX}" as those characters, which is
  // what one OpenRouter answer did (CHE-THM-108).
  text = wrapStrayMath(text);

  // Markdown that would otherwise print as literal punctuation. Bullets and
  // minus signs are left alone on purpose: a stripped "-" inside a formula is a
  // wrong answer, which is far worse than a visible bullet.
  text = text.replace(/^\s*#{1,6}\s+/gm, "");
  text = text.replace(/```[a-zA-Z]*\n?/g, "");
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "$1");

  // Drop empty display-math blocks that models occasionally emit between steps.
  text = text.replace(/(?:^|\n)[ \t]*\$\$[ \t\n]*\$\$[ \t]*(?=\n|$)/g, "");

  // Pull orphaned punctuation after display math (`$$x = 5$$.`) inside `$$...$$`.
  text = attachDisplayPunctuation(text);

  text = text.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return text;
}
