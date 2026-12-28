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
import { YearFilter } from "../components/year-filter";
import { PaperSectionHeader, SectionNav } from "../components/paper-section";
import { FeedbackStatusChips, FeedbackStatusBadge } from "../components/feedback-status";
import { WrittenSolutions } from "../components/admin/written-solutions";
import { paperSections } from "../lib/sections";
import { PaperPdfDocs } from "../components/pdf/pdf-docs";
import type { Question } from "../lib/types";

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
    name: "tab-corrupted \\text and \\times in JSON-decoded string still typeset cleanly",
    text: "Force is $F = 1.5 \times 10^{-2} \text{ N}$ at angle $\theta = 30^\\circ$.",
    mustContain: ["Force is", "1.5"],
  },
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
  {
    name: "display math trailing punctuation folds inside display block",
    text: "We get\n$$a = 0$$, where $a$ is acceleration.\n$$x = 5$$.",
    mustContain: ["where", "is acceleration."],
  },
  {
    name: "unicode and stray math inside parentheses keep outer parentheses in prose",
    text: "(using \\Delta U=q+w and α = 30°)",
    mustContain: ["(using", ")"],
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

{
  const displayPunctHtml = renderToStaticMarkup(
    React.createElement(MathText, { text: "We get\n$$a = 0$$, where $a$ is acceleration.", as: "div" }),
  );
  check(
    "display math comma is rendered inside katex-display, not orphaned after </span>",
    !/<\/span>\s*,/.test(displayPunctHtml) && displayPunctHtml.includes("katex-display"),
    displayPunctHtml,
  );

  const adjacentDisplayHtml = renderToStaticMarkup(
    React.createElement(MathText, {
      text: "Core concept:\n\n$$x = 1$$\n$$y = 2$$\n\nTherefore, $x + y = 3$.",
      as: "div",
    }),
  );
  check(
    "MathText strips redundant empty newline spans adjacent to display math blocks while keeping prose breaks",
    !adjacentDisplayHtml.includes('<span class="whitespace-pre-wrap">\n</span>') &&
      !adjacentDisplayHtml.includes('<span class="whitespace-pre-wrap">\n\n</span>') &&
      adjacentDisplayHtml.includes("Core concept:") &&
      adjacentDisplayHtml.includes("Therefore,"),
    adjacentDisplayHtml,
  );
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

// ---------------------------------------------------------------------------
// Year picker: the student must be able to see which years are in and which are
// out, and how many questions each one holds, without generating anything first.
// ---------------------------------------------------------------------------
const yearOpts = [
  { year: 2024, total: 132, mcq: 110, numerical: 22 },
  { year: 2020, total: 120, mcq: 96, numerical: 24 },
];

const pickerAll = renderToStaticMarkup(
  React.createElement(YearFilter, { options: yearOpts, selected: null, onChange: () => {} }),
);
check("every year is offered once", (pickerAll.match(/2024/g) ?? []).length >= 1 && pickerAll.includes("2020"), pickerAll);
check("each year shows how many questions it holds", pickerAll.includes("132 Q") && pickerAll.includes("120 Q"), pickerAll);
check("all years is the default summary", pickerAll.includes("All 2 years"), pickerAll);
check("the number of integer questions is called out", pickerAll.includes("22 int"), pickerAll);
check("no year is reported as excluded by default", !pickerAll.includes("Excluded:"), pickerAll);

const pickerOne = renderToStaticMarkup(
  React.createElement(YearFilter, { options: yearOpts, selected: [2024], onChange: () => {} }),
);
const pressedFor2024 = /<button[^>]*aria-pressed="true"[^>]*>\s*<span[^>]*>2024/.test(pickerOne);
const pressedFor2020 = /<button[^>]*aria-pressed="true"[^>]*>\s*<span[^>]*>2020/.test(pickerOne);
check("the chosen year reads as switched on", pressedFor2024, pickerOne.slice(0, 400));
check("the other year reads as switched off", !pressedFor2020, pickerOne.slice(0, 400));
check("switched-off years are named as excluded", pickerOne.includes("Excluded:"), pickerOne);
check("the summary counts only the chosen years", pickerOne.includes("132") && !pickerOne.includes("252 of"), pickerOne);

const pickerEmpty = renderToStaticMarkup(
  React.createElement(YearFilter, { options: [], selected: null, onChange: () => {} }),
);
check("an empty bank says so instead of showing nothing", pickerEmpty.includes("no year to choose from"), pickerEmpty);

// ---------------------------------------------------------------------------
// Paper sections: the point of the feature is that the three sections do not
// look alike, so the colour that distinguishes them is part of what is tested.
// ---------------------------------------------------------------------------
const sectioned = paperSections([
  { subject: "Physics" as const },
  { subject: "Physics" as const },
  { subject: "Chemistry" as const },
  { subject: "Mathematics" as const },
]);
const physicsHead = renderToStaticMarkup(React.createElement(PaperSectionHeader, { section: sectioned[0] }));
const chemistryHead = renderToStaticMarkup(React.createElement(PaperSectionHeader, { section: sectioned[1] }));
check("the section band names its letter", physicsHead.includes("Section A"), physicsHead.slice(0, 200));
check("the section band names its subject", physicsHead.includes("Physics"), physicsHead.slice(0, 200));
check("the section band counts its questions and marks", physicsHead.includes("2 questions") && physicsHead.includes("8 marks"), physicsHead.slice(0, 300));
check("the section band states its range", physicsHead.includes("Q1–Q2"), physicsHead.slice(0, 300));
check(
  "Physics and Chemistry sections are not the same colour",
  physicsHead.includes("#4f46e5") && chemistryHead.includes("#0d9488"),
  `${physicsHead.includes("#4f46e5")} / ${chemistryHead.includes("#0d9488")}`,
);
check("the anchor target exists for jumping", physicsHead.includes('id="section-A"'), physicsHead.slice(0, 200));

const nav = renderToStaticMarkup(React.createElement(SectionNav, { sections: sectioned }));
check("the jump bar links every section", ["#section-A", "#section-B", "#section-C"].every((href) => nav.includes(href)), nav);
check("a one-section paper has no jump bar", renderToStaticMarkup(React.createElement(SectionNav, { sections: sectioned.slice(0, 1) })) === "");


// ---------------------------------------------------------------------------
// Detailed solutions: the export is only worth printing if every question has
// a worked solution, bank solutions are marked verified, and written ones carry
// no label at all. "unverified" is a word a student must never read.
// ---------------------------------------------------------------------------
function testQuestion(overrides: Partial<Question> & Pick<Question, "id">): Question {
  return {
    year: 2025,
    session: "Session 1",
    exam_date: "2025-01-24",
    shift: "Shift 1",
    subject: "Physics",
    chapter: "Work, Energy and Power",
    concept: "",
    concept_cluster: "",
    type: "NUMERICAL",
    difficulty: "Moderate",
    statement_latex: "A body of mass $2\\,\\mathrm{kg}$ moves at $3\\,\\mathrm{m/s}$.",
    options_json: {},
    correct_answer: "12",
    solution_latex: "",
    solution_status: "none",
    diagram_urls: [],
    diagram_status: "none",
    source_ref: "",
    ...overrides,
  };
}

const bankQuestion = testQuestion({
  id: "PHY-T-001",
  solution_latex: "Kinetic energy is $\\tfrac{1}{2}mv^2 = 9\\,\\mathrm{J}$.",
  solution_status: "official",
});
const writtenQuestion = testQuestion({ id: "PHY-T-002", correct_answer: "C", type: "MCQ", options_json: { A: "$3$", B: "$6$", C: "$9$", D: "$12$" } });
const emptyQuestion = testQuestion({ id: "PHY-T-003" });

const solutionsDoc = renderToStaticMarkup(
  React.createElement(PaperPdfDocs, {
    paperTitle: "Render test paper",
    modeLabel: "Revision",
    subjectScope: "Physics",
    questions: [bankQuestion, writtenQuestion, emptyQuestion],
    generatedAt: "10 Dec 2026",
    markingLabel: "2025–2026 pattern",
    solutions: {
      // Written on the paper page for a question the bank had nothing for.
      "PHY-T-002": { latex: "The $\\tfrac{1}{2}mv^2$ value is $9\\,\\mathrm{J}$, so option C.", verified: false, source: "written" as const },
    },
  }),
);

check("the solutions export prints a stored solution", solutionsDoc.includes("Kinetic energy is"), "");
check("the solutions export prints a freshly written solution", solutionsDoc.includes("so option C"), "");
check(
  "exactly the bank solution is marked verified",
  (solutionsDoc.match(/Verified solution/g) ?? []).length === 1,
  String((solutionsDoc.match(/Verified solution/g) ?? []).length),
);
check(
  "a written solution is never labelled unverified",
  !/unverified/i.test(solutionsDoc),
  (solutionsDoc.match(/.{40}unverified.{40}/i) ?? [""])[0],
);
check("an AI-written solution is not called AI on a student's page", !/AI-written/i.test(solutionsDoc), "");
check(
  "the old dead-end fallback is gone",
  !solutionsDoc.includes("No worked solution available in the source"),
  "",
);
check(
  "a question still without a solution points at the export button",
  solutionsDoc.includes("Detailed Solutions"),
  "",
);
check("the solutions export says where to report a wrong solution", solutionsDoc.includes("fuxjee.vercel.app/feedback"), "");

const realPaperDoc = renderToStaticMarkup(
  React.createElement(PaperPdfDocs, {
    paperTitle: "JEE Main 28 Jan 2026 · Evening",
    modeLabel: "Real JEE Main Paper",
    subjectScope: "January session · PCM",
    questions: [bankQuestion, writtenQuestion],
    generatedAt: "18 Dec 2026",
    markingLabel: "2025–2026 pattern",
    isRealPaper: true,
  }),
);
check(
  "real paper PDF says questions come from that shift with no mixing from other dates",
  realPaperDoc.includes("official questions from JEE Main 28 Jan 2026 · Evening") &&
    !realPaperDoc.includes("drawn exclusively from your selected chapters"),
  "",
);

if (failures) {
  console.log(`\n${failures} RENDER TEST(S) FAILED`);
  process.exit(1);
}
console.log("\nALL RENDER TESTS PASSED");

// --- feedback triage: the owner must see every state, and only one on ---
const chipsHtml = renderToStaticMarkup(
  React.createElement(FeedbackStatusChips, { value: "in_progress", onChange: () => {} }),
);
check(
  "all five triage states are visible at once",
  ["New", "On it", "Done", "Unresolved", "Not required"].every((label) => chipsHtml.includes(`>${label}</button>`)),
  chipsHtml.slice(0, 300),
);
check(
  "only the current state reads as pressed",
  (chipsHtml.match(/aria-pressed="true"/g) ?? []).length === 1 && chipsHtml.includes('aria-pressed="true"'),
  String((chipsHtml.match(/aria-pressed="true"/g) ?? []).length),
);
check(
  "a done badge says Done",
  renderToStaticMarkup(React.createElement(FeedbackStatusBadge, { status: "done" })).includes(">Done<"),
);
check(
  "not-required is said plainly, not as an internal code",
  renderToStaticMarkup(React.createElement(FeedbackStatusBadge, { status: "not_required" })).includes("Not required"),
);

// --- the owner reading the written bank -----------------------------------
//
// Students meet a solution only after answering its question. The owner has to
// be able to read what the models wrote without creating a paper for every one,
// so the admin panel carries the list itself. Rendered here as the empty first
// state, which is also the state to check for a crash: hooks, fetch, no data.
const writtenHtml = renderToStaticMarkup(React.createElement(WrittenSolutions));
check("the written bank is readable from the admin panel", writtenHtml.includes("Written solutions"));
check("it says what it is doing before the first page arrives", writtenHtml.includes("Reading the bank"));
check(
  "the model that wrote a solution is part of the promise",
  writtenHtml.includes("the model that wrote each one") || writtenHtml.includes("Every model"),
);
