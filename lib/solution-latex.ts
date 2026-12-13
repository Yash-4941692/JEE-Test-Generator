import katex from "katex";
import { KATEX_MACROS, collapseOverEscaped, splitMath, wrapStrayMath } from "./math-segments";

/**
 * Structural checks on solution LaTeX.
 *
 * A solution is shown to students in the middle of their revision, so a broken
 * formula is worse than a withheld solution: it reads as "the site is broken".
 * Everything a model might slip in that KaTeX cannot render — or that would try
 * to pull in an image — is caught here before the text reaches the browser.
 */
export function latexProblem(text: string): string | null {
  if (!text || text.trim().length < 20) return "empty";
  if (/```/.test(text)) return "code fence";
  if (/\\begin\{align\*?\}/.test(text)) return "\\begin{align} is not supported by KaTeX";
  if (/\\ce\{/.test(text)) return "\\ce is not supported by KaTeX";
  if (/\\(?:tag|label)\{/.test(text)) return "\\tag/\\label are not supported by KaTeX";
  if (/(^|\n)\s*#{1,6}\s/.test(text)) return "markdown heading";
  if (/\*\*/.test(text)) return "markdown bold";

  // No pictures: diagrams belong to the question, and a solution that points at
  // an image we do not have shows a broken-image frame instead of working.
  if (/!\[[^\]]*\]\(/.test(text)) return "markdown image";
  if (/\\includegraphics/.test(text)) return "embedded image";
  if (/<\/?[a-zA-Z][^>]*>/.test(text)) return "HTML or image tag";

  const dollars = (text.match(/(?<!\\)\$/g) ?? []).length;
  if (dollars % 2 !== 0) return "unbalanced $ delimiters";
  if ((text.match(/\$\$/g) ?? []).length % 2 !== 0) return "unbalanced $$ delimiters";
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
    if (segment.type !== "math") continue;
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
  let text = (input ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return text;

  // Delimiters the renderer understands.
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => `$$\n${inner.trim()}\n$$`);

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

  text = text.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return text;
}
