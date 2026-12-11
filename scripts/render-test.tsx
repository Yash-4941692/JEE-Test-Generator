/**
 * Render tests: the last line of defence for what a student actually sees.
 *
 * `engine-test.ts` checks the markup transforms on strings; this file pushes the
 * same text through the real `MathText` component and inspects the HTML.
 *
 * Two different failures are covered, because they look nothing alike:
 *
 *  - markup that never became maths (`$…$`, a stray backtick, a literal `**`),
 *  - maths that KaTeX refused, which `MathText` renders as raw TeX in a `<code>`
 *    block. That fallback is why `mustRenderMath` exists: a formula that KaTeX
 *    throws on looks like "field of code" to a student, and only checking for
 *    "no `$` left" would call it a pass. It is how a macro that mapped `\vec`
 *    to itself hid for weeks — 210 formulas across the bank printed as
 *    `\vec{A}` instead of a vector.
 *
 * Run with `npm run test:render` (needs the `react-jsx` transform, which is why
 * `tsconfig.render.json` exists — the app itself uses Next's `preserve`).
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import katex from "katex";
import { MathText } from "../components/math-text";

type Case = {
  name: string;
  text: string;
  /** Fragments the rendered HTML must keep. */
  mustContain?: string[];
  /** Defaults to true: the case must produce real KaTeX, never the raw-TeX fallback. */
  mustRenderMath?: boolean;
};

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
    mustRenderMath: false,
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
    name: "image syntax never becomes a broken image",
    text: "See the figure ![diagram](https://example.com/missing.png) above.",
    mustRenderMath: false,
  },

  // ---- the exact question that exposed the broken `\vec` macro ------------
  {
    name: "vector rotation question: statement",
    text:
      "A vector $\\vec{A}$ is rotated by a small angle $\\Delta\\theta$ radian ($\\Delta\\theta \\ll 1$) to get a new vector $\\vec{B}$. In that case $|\\vec{B} - \\vec{A}|$ is :",
    mustContain: ["A vector", "is :"],
  },
  {
    name: "vector rotation question: option A",
    text: "$0$",
    mustContain: [">0<"],
  },
  {
    name: "vector rotation question: option B",
    text: "$|\\vec{A}|\\left(1 - \\frac{\\Delta\\theta^2}{2}\\right)$",
  },
  {
    name: "vector rotation question: option C",
    text: "$|\\vec{A}|\\Delta\\theta$",
  },
  {
    name: "vector rotation question: option D",
    text: "$|\\vec{B}|\\Delta\\theta - |\\vec{A}|$",
  },

  // ---- real bank rows that all contain `\vec` or another accent -----------
  {
    name: "bank: position vector with hat basis",
    text:
      "The position vector of a particle changes with time according to the relation $\\vec{r}(t) = 15t^2\\hat{i} + (4 - 20t^2)\\hat{j}$. What is the magnitude of the acceleration at $t = 1$ ?",
  },
  {
    name: "bank: velocity with units inside \\text",
    text:
      "The position vector of a moving body at any instant of time is given as $\\vec{r} = (5t^2\\hat{i} - 5t\\hat{j})\\text{ m}$. The magnitude and direction of velocity at $t = 2\\text{ s}$ is,",
  },
  {
    name: "bank: circular motion position vector",
    text:
      "A particle moves such that its position vector $\\vec{r}(t) = \\cos\\omega t\\hat{i} + \\sin\\omega t\\hat{j}$ where $\\omega$ is a constant and $t$ is time.",
  },
  {
    name: "bank: overrightarrow",
    text: "A force $\\overrightarrow{F}$ acts on a body and the displacement is $\\overrightarrow{s}$.",
  },
  {
    name: "bank: equilibrium arrows",
    text: "$\\text{N}_2 + 3\\text{H}_2 \\rightleftharpoons 2\\text{NH}_3$",
  },

  // ---- the fallback itself, which must still read calmly ------------------
  {
    name: "a formula KaTeX cannot parse still reads as text",
    text: "A broken formula $\\frac{1}{$ should not print an error box.",
    mustRenderMath: false,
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

// Guard the guard: these must render with the macro set the app ships.
check("KaTeX renders \\vec without any macro", !katex.renderToString("\\vec{A}", { throwOnError: true }).includes("katex-error"));

for (const testCase of cases) {
  const html = renderToStaticMarkup(React.createElement(MathText, { text: testCase.text, as: "div" }));
  const plain = html.replace(/<[^>]+>/g, "");
  const expectMath = testCase.mustRenderMath ?? true;

  check(`${testCase.name}: no KaTeX parse error`, !html.includes("katex-error"), plain.slice(0, 160));
  check(`${testCase.name}: no raw LaTeX environment`, !/\\begin\{/.test(plain), plain.slice(0, 160));
  check(`${testCase.name}: no stray backtick`, !plain.includes("`"), plain.slice(0, 160));
  check(`${testCase.name}: no stray asterisk`, !/\*/.test(plain), plain.slice(0, 160));
  check(`${testCase.name}: no stray dollar sign`, !plain.includes("$"), plain.slice(0, 160));
  check(`${testCase.name}: no image tag`, !/<img/i.test(html), plain.slice(0, 160));

  if (expectMath) {
    check(`${testCase.name}: maths actually typeset`, html.includes('class="katex"'), plain.slice(0, 160));
    check(`${testCase.name}: no raw-TeX fallback block`, !html.includes("<code>"), plain.slice(0, 160));
  }

  for (const fragment of testCase.mustContain ?? []) {
    check(`${testCase.name}: keeps "${fragment.replace(/<[^>]+>/g, "")}"`, html.includes(fragment), html.slice(0, 200));
  }
}

// ---- every LaTeX command that appears anywhere in the question bank --------
// One plausible use each. A command KaTeX does not know (or a macro that maps a
// command to itself) fails here before a student ever sees it.
const bankCommands: Record<string, string> = {
  text: "\\text{ m/s}",
  frac: "\\frac{a}{b}",
  sqrt: "\\sqrt{3}",
  hat: "\\hat{i}",
  vec: "\\vec{A}",
  times: "2 \\times 3",
  alpha: "\\alpha",
  circ: "90^\\circ",
  theta: "\\theta",
  beta: "\\beta",
  pm: "\\pm 2",
  to: "A \\to B",
  sin: "\\sin x",
  tan: "\\tan x",
  Delta: "\\Delta t",
  pi: "\\pi",
  mu: "\\mu",
  cos: "\\cos x",
  overrightarrow: "\\overrightarrow{AB}",
  epsilon: "\\epsilon",
  rho: "\\rho",
  rightarrow: "A \\rightarrow B",
  cdot: "2 \\cdot 3",
  eta: "\\eta",
  in: "x \\in A",
  omega: "\\omega",
  mathbf: "\\mathbf{v}",
  Omega: "\\Omega",
  lambda: "\\lambda",
  sigma: "\\sigma",
  hbar: "\\hbar",
  mathrm: "\\mathrm{d}",
  tau: "\\tau",
  max: "\\max(a, b)",
  sec: "\\sec x",
  phi: "\\phi",
  le: "a \\le b",
  ell: "\\ell",
  ln: "\\ln x",
  delta: "\\delta",
  rightleftharpoons: "A \\rightleftharpoons B",
  partial: "\\partial x",
  Rightarrow: "A \\Rightarrow B",
  nu: "\\nu",
  Gamma: "\\Gamma",
  dot: "\\dot{x}",
  log: "\\log x",
  perp: "a \\perp b",
  ll: "a \\ll b",
  ge: "a \\ge b",
  exp: "\\exp x",
  leftrightarrows: "A \\leftrightarrows B",
  longrightarrow: "A \\longrightarrow B",
  approx: "a \\approx b",
  varphi: "\\varphi",
  cot: "\\cot x",
};

const failedCommands: string[] = [];
for (const [name, body] of Object.entries(bankCommands)) {
  const html = renderToStaticMarkup(React.createElement(MathText, { text: `$${body}$` }));
  if (html.includes("<code>") || html.includes("katex-error") || !html.includes('class="katex"')) {
    failedCommands.push(`\\${name}`);
  }
}
check(
  `all ${Object.keys(bankCommands).length} LaTeX commands used in the bank render`,
  failedCommands.length === 0,
  failedCommands.join(", "),
);

if (failures) {
  console.log(`\n${failures} RENDER TEST(S) FAILED`);
  process.exit(1);
}
console.log("\nALL RENDER TESTS PASSED");
