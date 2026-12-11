import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import katex from "katex";
import { MathText } from "./components/math-text";

const cases: Array<[string, string]> = [
  ["italic + backticks", "If *θ* is the angle and the relation is `R = \\frac{u^2 \\sin 2\\theta}{g}`, which of the following is **not** the maximum range?"],
  ["bare aligned block", "Substituting the dimensional formulas of each quantity: \\begin{aligned} \\left[\\frac{dQ}{dt}\\right] &= \\mathrm{ML^2T^{-3}} \\\\ [x] &= \\mathrm{L} \\end{aligned} Substituting these dimensions into the expression:"],
  ["unicode maths", "The ratio 2:3 ≤ 1 × 10⁶ and the length is 5 m² at 100°C."],
  ["display + inline mix", "Using $v = u + at$ we get\n\n$$s = ut + \\tfrac{1}{2}at^2$$\n\nso the answer is $12\\,\\mathrm{m}$."],
];

let failures = 0;
for (const [name, text] of cases) {
  const html = renderToStaticMarkup(React.createElement(MathText, { text, as: "div" }));
  const problems: string[] = [];
  if (html.includes("katex-error")) problems.push("katex-error");
  if (/\\begin\{/.test(html)) problems.push("raw \\begin");
  if (html.includes("`")) problems.push("stray backtick");
  if (/\*\*?/.test(html)) problems.push("stray asterisk");
  // text content should not contain $ delimiters
  const plain = html.replace(/<[^>]+>/g, "");
  if (plain.includes("$")) problems.push("stray $");
  console.log(`${problems.length ? "FAIL" : "ok  "} ${name}${problems.length ? " -> " + problems.join(", ") : ""}`);
  if (problems.length) {
    failures += 1;
    console.log("   ", plain.slice(0, 200));
  }
  void katex;
}
process.exit(failures ? 1 : 0);
