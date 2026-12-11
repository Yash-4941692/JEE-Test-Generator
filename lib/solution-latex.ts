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
