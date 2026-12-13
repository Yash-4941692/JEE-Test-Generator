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
