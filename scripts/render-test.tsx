/**
 * Render tests: the last line of defence for what a student actually sees.
 *
 * `engine-test.ts` checks the markup transforms on strings; this file pushes the
 * same text through the real `MathText` component and inspects the HTML. A
 * solution or question that reaches a student must never contain a raw
 * `\begin{`, a stray backtick, a literal `$` or KaTeX's red parser message.
 *
 * Run with `npm run test:render` (needs the `react-jsx` transform, which is why
 * `tsconfig.render.json` exists — the app itself uses Next's `preserve`).
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MathText } from "../components/math-text";

type Case = { name: string; text: string; mustContain?: string[] };

const cases: Case[] = [
  {
    name: "italic symbol and backticked formula in one sentence",
    text:
      "If *θ* is the angle and the relation is `R = \\frac{u^2 \\sin 2\\theta}{g}`, which of the following is **not** the maximum range?",
    mustContain: ["<strong>not</strong>"],
  },
  {
    name: "word emphasis stays emphasis",
    text: "Which of the following is *not* a meaningful physical quantity?",
    mustContain: ["<em>not</em>"],
  },
  {
    name: "alignment block pasted into prose without delimiters",
    text:
      "Substituting the dimensional formulas of each quantity: \\begin{aligned} \\left[\\frac{dQ}{dt}\\right] &= \\mathrm{ML^2T^{-3}} \\\\ [x] &= \\mathrm{L} \\\\ [A] &= \\mathrm{L^2} \\end{aligned} Substituting these dimensions into the expression:",
    mustContain: ["Substituting the dimensional formulas", "Substituting these dimensions into the expression"],
  },
  {
    name: "unicode maths and units",
    text: "The ratio 2:3 ≤ 1 × 10⁶ and the length is 5 m² at 100°C.",
  },
  {
    name: "inline and display maths in one solution",
    text: "Using $v = u + at$ we get\n\n$$s = ut + \\tfrac{1}{2}at^2$$\n\nso the answer is $12\\,\\mathrm{m}$.",
  },
  {
    name: "a formula KaTeX cannot parse still reads as text",
    text: "A broken formula $\\frac{1}{$ should not print an error box.",
  },
  {
    name: "image syntax never becomes a broken image",
    text: "See the figure ![diagram](https://example.com/missing.png) above.",
  },
];

let failures = 0;

function check(name: string, condition: boolean, detail?: string) {
  if (condition) {
    console.log(`ok  : ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

for (const testCase of cases) {
  const html = renderToStaticMarkup(
    React.createElement(MathText, { text: testCase.text, as: "div" }),
  );
  const plain = html.replace(/<[^>]+>/g, "");

  check(`${testCase.name}: no KaTeX parse error`, !html.includes("katex-error"), plain.slice(0, 160));
  check(`${testCase.name}: no raw LaTeX environment`, !/\\begin\{/.test(plain), plain.slice(0, 160));
  check(`${testCase.name}: no stray backtick`, !plain.includes("`"), plain.slice(0, 160));
  check(`${testCase.name}: no stray asterisk`, !/\*/.test(plain), plain.slice(0, 160));
  check(`${testCase.name}: no stray dollar sign`, !plain.includes("$"), plain.slice(0, 160));
  check(`${testCase.name}: no image tag`, !/<img/i.test(html), plain.slice(0, 160));
  for (const fragment of testCase.mustContain ?? []) {
    check(`${testCase.name}: keeps "${fragment.replace(/<[^>]+>/g, "")}"`, html.includes(fragment), html.slice(0, 200));
  }
}

if (failures) {
  console.log(`\n${failures} RENDER TEST(S) FAILED`);
  process.exit(1);
}
console.log("\nALL RENDER TESTS PASSED");
