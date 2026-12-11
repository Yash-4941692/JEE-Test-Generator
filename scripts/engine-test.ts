import { generatePaper, buildMockSelection, computeMockAvailability, selectQuestions, type PoolQuestion } from "../lib/generator";
import { summarizeAttempt, answerMatches, marksFor, chapterSeries } from "../lib/scoring";
import { makeQuestionId } from "../lib/question-id";
import { normalizeDifficulty, normalizeQuestionType, readDifficulty, readQuestionDifficulty } from "../lib/question-type";
import { readFileSync } from "node:fs";
import { renderChapterDoc } from "../lib/chapter-doc";
import { formatBytes, importList } from "../lib/bulk-import";
import {
  ALL_CHAPTERS,
  AMBIGUOUS_CHAPTERS,
  LEGACY_CHAPTER_ALIASES,
  SYLLABUS,
  TEXTBOOK_CHAPTER_ALIASES,
  TOTAL_UNITS,
  canonicalChapter,
  chapterError,
  isAmbiguousChapter,
  suggestChapters,
} from "../lib/syllabus";
import { normalizeMarkup } from "../lib/question-markup";
import { latexProblem } from "../lib/solution-latex";
import { signSolution, solutionSignatureValid } from "../lib/solution-signature";
import type { MockAttempt, Question, QuestionResult, Subject } from "../lib/types";

const subjects: Subject[] = ["Physics", "Chemistry", "Mathematics"];
const difficulties = ["Easy", "Moderate", "Hard"] as const;

function makePool(perSubject = 120): PoolQuestion[] {
  const pool: PoolQuestion[] = [];
  subjects.forEach((subject, si) => {
    for (let i = 0; i < perSubject; i++) {
      const isNum = i % 5 === 0; // 20% numerical
      pool.push({
        id: `${subject}-${i}`,
        subject,
        chapter: ["Kinematics", "Thermodynamics", "Calculus"][si],
        type: isNum ? "NUMERICAL" : "MCQ",
        difficulty: difficulties[i % 3],
        year: 2015 + (i % 9),
        session: i % 2 === 0 ? "Session 1" : "Session 2",
        concept_cluster: `cluster-${i % 7}`,
      });
    }
  });
  return pool;
}

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (!cond) { failures++; console.log("FAIL:", name, extra ?? ""); }
  else console.log("ok  :", name);
}

const pool = makePool();

// --- generator ---
const revision = generatePaper({ pool, subjects, count: 30, mode: "revision", seed: 42 });
check("revision delivers 30", revision.questions.length === 30, revision.questions.length);
check("revision balanced 10/10/10", subjects.every(s => revision.perSubject[s] === 10), revision.perSubject);
check("revision unique ids", new Set(revision.questions.map(q => q.id)).size === 30);

const challenge = generatePaper({ pool, subjects, count: 30, mode: "challenge", seed: 7 });
const hardShare = challenge.questions.filter(q => q.difficulty === "Hard").length / challenge.questions.length;
check("challenge is hard-weighted", hardShare >= 0.5, hardShare);

const weakAccuracy = { "Physics::Kinematics": { accuracy: 10, attempts: 5 }, "Chemistry::Thermodynamics": { accuracy: 90, attempts: 5 } };
const weak = selectQuestions(pool.filter(q => q.subject === "Physics"), 20, "weak", { chapterAccuracy: weakAccuracy, rand: Math.random });
check("weak mode pulls from weak chapter", weak.every(q => q.chapter === "Kinematics"));

const single = generatePaper({ pool, subjects: ["Chemistry"], count: 25, mode: "practice", seed: 3 });
check("single-subject delivers 25", single.questions.length === 25 && single.questions.every(q => q.subject === "Chemistry"));

const tooMany = generatePaper({ pool, subjects, count: 400, mode: "practice", seed: 3 });
check("oversized request caps at pool size", tooMany.questions.length === 360, tooMany.questions.length);

// --- mock ---
const availability = computeMockAvailability(pool, subjects);
check("mock availability full", availability.every(a => a.enough), availability);
const mock = buildMockSelection(pool, subjects, { allowPartial: false, seed: 11 });
check("mock returns 75", mock.questions.length === 75, mock.questions.length);
check("mock not partial", mock.isPartial === false);
subjects.forEach(s => {
  const qs = mock.questions.filter(q => q.subject === s);
  check(`${s} 20 MCQ + 5 numerical`, qs.filter(q => q.type === "MCQ").length === 20 && qs.filter(q => q.type === "NUMERICAL").length === 5,
    { mcq: qs.filter(q => q.type === "MCQ").length, num: qs.filter(q => q.type === "NUMERICAL").length });
});

const thinPool = pool.filter(q => q.subject !== "Mathematics" || q.type === "NUMERICAL");
check("thin pool refuses full launch", buildMockSelection(thinPool, subjects, { allowPartial: false }).questions.length === 0);
const partial = buildMockSelection(thinPool, subjects, { allowPartial: true, seed: 5 });
check("partial launch produces fewer questions", partial.questions.length > 0 && partial.questions.length < 75 && partial.isPartial, partial.questions.length);

// --- scoring ---
const questions: Question[] = mock.questions.slice(0, 10).map((p, i) => ({
  ...p, exam_date: "", shift: "", concept: "", statement_latex: "s", options_json: { A: "1", B: "2", C: "3", D: "4" },
  correct_answer: p.type === "MCQ" ? "B" : "42", solution_latex: "", diagram_urls: [], diagram_status: "none", source_ref: "",
}));

const allCorrect = Object.fromEntries(questions.map(q => [q.id, q.correct_answer]));
const correctSummary = summarizeAttempt(questions, allCorrect, "2025_2026", false);
check("all correct = 4 each", correctSummary.total_marks === questions.length * 4, correctSummary.total_marks);
check("accuracy 100", correctSummary.accuracy === 100);
check("max marks 300", correctSummary.max_marks === 300);

const allWrong = Object.fromEntries(questions.map(q => [q.id, q.type === "MCQ" ? "A" : "0"]));
const wrong2025 = summarizeAttempt(questions, allWrong, "2025_2026", false);
check("all wrong 2025 => -1 each", wrong2025.total_marks === -questions.length, wrong2025.total_marks);
const wrongPre = summarizeAttempt(questions, allWrong, "pre_2025", false);
const numCount = questions.filter(q => q.type === "NUMERICAL").length;
const mcqCount = questions.length - numCount;
check("pre-2025 numerical has no negative", wrongPre.total_marks === -mcqCount, { got: wrongPre.total_marks, expected: -mcqCount });
check("unattempted scores zero", summarizeAttempt(questions, {}, "2025_2026", false).total_marks === 0);
check("partial max marks recalcs", summarizeAttempt(questions.slice(0, 5), {}, "2025_2026", true).max_marks === 20);

// --- answers ---
check("numerical tolerance", answerMatches("42.0", "42") && answerMatches("3.14", "3.140000000"));
check("mcq case-insensitive", answerMatches("b", "B"));
check("empty is wrong", !answerMatches("", "B"));

// --- marks ---
check("marks mcq wrong", marksFor("MCQ", "2025_2026", "incorrect") === -1);
check("marks numerical pre-2025", marksFor("NUMERICAL", "pre_2025", "incorrect") === 0);

// --- ids ---
check("ids stable", makeQuestionId("Physics", 2023, "Session 1", "A  ball   drops") === makeQuestionId("Physics", 2023, "Session 1", "A ball drops"));
check("ids differ by subject", makeQuestionId("Physics", 2023, "Session 1", "same") !== makeQuestionId("Chemistry", 2023, "Session 1", "same"));

// --- question type normalisation (the importer used to turn "Numerical" into MCQ) ---
for (const label of ["NUMERICAL", "Numerical", "numerical", "NUM", "Numeric", "Integer", "NAT", "Subjective"]) {
  check(`type "${label}" -> NUMERICAL`, normalizeQuestionType(label) === "NUMERICAL");
}
for (const label of ["MCQ", "mcq", "Multiple Choice", "Single Correct", "SCQ"]) {
  check(`type "${label}" -> MCQ`, normalizeQuestionType(label, { A: "1", B: "2" }) === "MCQ");
}
check("missing type with options -> MCQ", normalizeQuestionType(undefined, { A: "1", B: "2" }) === "MCQ");
check("missing type without options -> NUMERICAL", normalizeQuestionType(undefined, {}) === "NUMERICAL");
check("unknown label with 4 options -> MCQ", normalizeQuestionType("xyz", { A: "1", B: "2", C: "3", D: "4" }) === "MCQ");

// --- difficulty normalisation (an import used to make every row "Moderate") ---
for (const label of ["Easy", "easy", "EASY", "Simple", "Basic", "1"]) {
  check(`difficulty "${label}" -> Easy`, normalizeDifficulty(label) === "Easy");
}
for (const label of ["Moderate", "Medium", "medium", "Average", "Normal", "2", undefined, ""]) {
  check(`difficulty "${String(label)}" -> Moderate`, normalizeDifficulty(label) === "Moderate");
}
for (const label of ["Hard", "hard", "Difficult", "difficult", "Tough", "Advanced", "3"]) {
  check(`difficulty "${label}" -> Hard`, normalizeDifficulty(label) === "Hard");
}

// Imports carry difficulty in more shapes than a bare "Easy"/"Moderate"/"Hard".
// Anything here that used to fall through silently became "Moderate" and made a
// whole chapter look uniform on the site.
const difficultyShapes: [string, unknown, "Easy" | "Moderate" | "Hard"][] = [
  ["Easy (1)", "Easy (1)", "Easy"],
  ["easy level 1", "easy level 1", "Easy"],
  ["L1", "L1", "Easy"],
  ["LVL 1", "Lvl 1", "Easy"],
  ["1 - Easy", "1 - Easy", "Easy"],
  ["E1", "E1", "Easy"],
  ["Medium (2)", "Medium (2)", "Moderate"],
  ["Level 2", "Level 2", "Moderate"],
  ["L2", "L2", "Moderate"],
  ["Mod", "Mod", "Moderate"],
  ["Balanced", "Balanced", "Moderate"],
  ["Hard (3)", "Hard (3)", "Hard"],
  ["Level 3", "Level 3", "Hard"],
  ["L3", "L3", "Hard"],
  ["Very Hard", "Very Hard", "Hard"],
  ["H3", "H3", "Hard"],
  ["4 (five-point scale)", 4, "Hard"],
  ["5 (five-point scale)", 5, "Hard"],
  ['nested {"level":"Hard"}', { level: "Hard" }, "Hard"],
  ['nested {"label":"Easy"}', { label: "Easy" }, "Easy"],
  ["numeric 1", 1, "Easy"],
  ["numeric 2", 2, "Moderate"],
  ["numeric 3", 3, "Hard"],
];
for (const [name, raw, expected] of difficultyShapes) {
  const reading = readDifficulty(raw);
  check(`difficulty shape ${name} -> ${expected}`, reading.value === expected, reading.value);
  check(`difficulty shape ${name} is recognised`, reading.recognised === true, reading.raw);
}

// Alternate key spellings, so `difficulty_level: "Hard"` cannot silently flatten.
const keyShapes: [string, Record<string, unknown>, "Easy" | "Moderate" | "Hard", boolean][] = [
  ["difficulty_level", { difficulty_level: "Hard" }, "Hard", true],
  ["difficultyLevel", { difficultyLevel: "Easy" }, "Easy", true],
  ["level", { level: "Hard" }, "Hard", true],
  ["complexity", { complexity: "Easy" }, "Easy", true],
  ["hardness", { hardness: "Medium" }, "Moderate", true],
  ["missing key", { difficulty: undefined }, "Moderate", false],
  ["blank value", { difficulty: "  " }, "Moderate", false],
  ["unknown word", { difficulty: "Savage" }, "Moderate", false],
];
for (const [name, record, expected, recognised] of keyShapes) {
  const reading = readQuestionDifficulty(record);
  check(`difficulty key ${name} -> ${expected}`, reading.value === expected, reading.value);
  check(
    `difficulty key ${name} recognised=${recognised}`,
    reading.recognised === recognised,
    reading.raw,
  );
}
// The three the site must never lose: a mixed file keeps its mix.
const mixedFile = [
  { difficulty: "Easy" },
  { difficulty: "Easy (1)" },
  { difficulty: "Moderate" },
  { difficulty: "Hard" },
  { difficulty: { level: "Hard" } },
  { difficulty: "hard" },
];
const mix = { Easy: 0, Moderate: 0, Hard: 0 };
for (const item of mixedFile) mix[readQuestionDifficulty(item).value] += 1;
check("mixed import keeps 2 Easy", mix.Easy === 2, mix.Easy);
check("mixed import keeps 1 Moderate", mix.Moderate === 1, mix.Moderate);
check("mixed import keeps 3 Hard", mix.Hard === 3, mix.Hard);

// --- chapter list: chapter-level, not NTA-unit level ---
const physics = SYLLABUS.Physics.map((c) => c.name);
const chemistry = SYLLABUS.Chemistry.map((c) => c.name);
const maths = SYLLABUS.Mathematics.map((c) => c.name);

check("Physics has 28 chapters", physics.length === 28, physics.length);
check("Chemistry has 21 chapters", chemistry.length === 21, chemistry.length);
check("Mathematics has 22 chapters", maths.length === 22, maths.length);
check("TOTAL_UNITS matches the list", TOTAL_UNITS === ALL_CHAPTERS.length, TOTAL_UNITS);

const allNames = ALL_CHAPTERS.map((c) => c.chapter);
check("no duplicate chapter name", new Set(allNames).size === allNames.length);
check("every chapter has topics", ALL_CHAPTERS.every((c) => c.topics.length > 0));

// The combined NTA-unit names must be gone, and the split ones present.
for (const gone of ["Optics", "Atoms and Nuclei", "Oscillations and Waves", "Electronic Devices", "Electrostatics", "Mechanical Properties of Solids and Fluids", "Electromagnetic Induction and Alternating Currents", "Magnetic Effects of Current and Magnetism", "Rotational Motion and Rigid Body Dynamics"]) {
  check(`combined chapter "${gone}" is gone`, !physics.includes(gone));
}
for (const present of ["Circular Motion", "Semiconductors", "Oscillations", "Waves", "Ray Optics", "Wave Optics", "Atoms", "Nuclei", "Electromagnetic Induction", "Alternating Current", "Mechanical Properties of Solids", "Mechanical Properties of Fluids", "Electric Charges and Fields", "Magnetism and Matter"]) {
  check(`chapter "${present}" exists`, physics.includes(present));
}
check("Kinematics stays a single chapter", canonicalChapter("Physics", "Kinematics") === "Kinematics");

// Legacy unit names that map onto exactly one chapter still import.
check('"Electronic Devices" -> Semiconductors', canonicalChapter("Physics", "Electronic Devices") === "Semiconductors");
check(
  '"Rotational Motion and Rigid Body Dynamics" -> Rotational Motion',
  canonicalChapter("Physics", "Rotational Motion and Rigid Body Dynamics") === "Rotational Motion",
);
check('"kinematics " still resolves', canonicalChapter("Physics", " kinematics ") === "Kinematics");
check('"Units & Measurement" still resolves', canonicalChapter("Physics", "Units & Measurement") === "Units and Measurements");

// A name that was split in two must not be guessed; it gets suggestions instead.
check('"Optics" is no longer a chapter', canonicalChapter("Physics", "Optics") === null);
const opticsHints = suggestChapters("Physics", "Optics");
check('"Optics" suggests Ray Optics', opticsHints.includes("Ray Optics"), opticsHints);
check('"Optics" suggests Wave Optics', opticsHints.includes("Wave Optics"), opticsHints);
check('"Atoms and Nuclei" is no longer a chapter', canonicalChapter("Physics", "Atoms and Nuclei") === null);
const atomsHints = suggestChapters("Physics", "Atoms and Nuclei");
check('"Atoms and Nuclei" suggests Atoms', atomsHints.includes("Atoms"), atomsHints);
check('"Atoms and Nuclei" suggests Nuclei', atomsHints.includes("Nuclei"), atomsHints);
check('"Thermodynamics" is still accepted', canonicalChapter("Physics", "thermodynamics") === "Thermodynamics");
check('unknown chapter "Quantum Field Theory" stays null', canonicalChapter("Physics", "Quantum Field Theory") === null);

// Small wording differences must not block an import.
check(
  '"Some Basic Concepts of Chemistry" -> "Some Basic Concepts in Chemistry"',
  canonicalChapter("Chemistry", "Some Basic Concepts of Chemistry") === "Some Basic Concepts in Chemistry",
);
check(
  "that chapter name works in lower case",
  canonicalChapter("Chemistry", "some basic concepts of chemistry") === "Some Basic Concepts in Chemistry",
);
check(
  "singular/plural does not matter",
  canonicalChapter("Chemistry", "Some Basic Concept of Chemistry") === "Some Basic Concepts in Chemistry",
);
check(
  '"Chemical Bonding" resolves to the full chapter',
  canonicalChapter("Chemistry", "Chemical Bonding") === "Chemical Bonding and Molecular Structure",
);
check(
  '"Organic Chemistry" resolves uniquely',
  canonicalChapter("Chemistry", "Organic Chemistry") === "Basic Principles of Organic Chemistry",
);
check(
  '"Thermodynamics" in Chemistry is Chemical Thermodynamics',
  canonicalChapter("Chemistry", "Thermodynamics") === "Chemical Thermodynamics",
);
check(
  '"Work Energy and Power" (no commas) still resolves',
  canonicalChapter("Physics", "Work Energy and Power") === "Work, Energy and Power",
);
check(
  '"Trigonometry" is ambiguous and stays null',
  canonicalChapter("Mathematics", "Trigonometry") === null,
);
check(
  '"Trigonometry" suggests its three chapters',
  suggestChapters("Mathematics", "Trigonometry").length === 3,
  suggestChapters("Mathematics", "Trigonometry"),
);

// --- chapter names: the textbook title must not be refused on wording alone ---
// Papers are imported one NCERT chapter per file, so the title printed on the page
// ("Structure of Atom") arrives instead of the name this app stores ("Atomic
// Structure"). Rejecting it refused the whole file, and the admin had to rewrite
// the JSON to match our vocabulary.
const renamed: Array<[Subject, string, string]> = [
  ["Chemistry", "Structure of Atom", "Atomic Structure"],
  ["Chemistry", "Structure of the Atom", "Atomic Structure"],
  ["Chemistry", "The p-Block Elements", "p-Block Elements"],
  ["Chemistry", "The d- and f-Block Elements", "d- and f-Block Elements"],
  ["Chemistry", "Haloalkanes and Haloarenes", "Organic Compounds Containing Halogens"],
  ["Chemistry", "Alcohols, Phenols and Ethers", "Organic Compounds Containing Oxygen"],
  ["Chemistry", "Aldehydes, Ketones and Carboxylic Acids", "Organic Compounds Containing Oxygen"],
  ["Chemistry", "Amines", "Organic Compounds Containing Nitrogen"],
  ["Physics", "Motion in a Straight Line", "Kinematics"],
  ["Physics", "Magnetic Effects of Current", "Moving Charges and Magnetism"],
  ["Physics", "EMI", "Electromagnetic Induction"],
  ["Mathematics", "Trigonometric Functions", "Trigonometric Ratios and Identities"],
  ["Mathematics", "Limits and Derivatives", "Limit, Continuity and Differentiability"],
];
for (const [subject, written, stored] of renamed) {
  const got = canonicalChapter(subject, written);
  check(`"${written}" imports as ${stored}`, got === stored, got);
}

// An alias aimed at a chapter that does not exist would accept a file and then
// have nowhere to store it, so every target must be a real chapter of its subject.
for (const subject of subjects) {
  for (const table of [LEGACY_CHAPTER_ALIASES[subject], TEXTBOOK_CHAPTER_ALIASES[subject]]) {
    for (const [written, stored] of Object.entries(table)) {
      check(
        `alias "${written}" -> "${stored}" is a real ${subject} chapter`,
        SYLLABUS[subject].some((c) => c.name === stored),
        stored,
      );
    }
  }
}

// A name that covers two chapters must never be guessed: half a file would land
// in the wrong chapter without anyone noticing, and the analytics and papers
// would follow it there.
const twoChapters: Array<[Subject, string]> = [
  ["Physics", "Optics"],
  ["Physics", "Atoms and Nuclei"],
  ["Physics", "Electrostatics"],
  ["Physics", "Motion in a Plane"],
  ["Chemistry", "Redox Reactions and Electrochemistry"],
  ["Mathematics", "Sets, Relations and Functions"],
  ["Mathematics", "Complex Numbers and Quadratic Equations"],
  ["Mathematics", "Matrices and Determinants"],
];
for (const [subject, written] of twoChapters) {
  const got = canonicalChapter(subject, written);
  check(`"${written}" is refused, not guessed`, got === null, got);
  check(`"${written}" is reported as covering two chapters`, isAmbiguousChapter(subject, written));
}
// Each two-chapter name has to point at real chapters, and at least two of them,
// otherwise the message would send the admin looking for a chapter we do not have.
for (const subject of subjects) {
  for (const [written, parts] of Object.entries(AMBIGUOUS_CHAPTERS[subject])) {
    check(
      `"${written}" names only real ${subject} chapters`,
      parts.every((part) => SYLLABUS[subject].some((c) => c.name === part)),
      parts,
    );
    check(`"${written}" covers at least two chapters`, parts.length >= 2, parts.length);
  }
}
check(
  "the refusal names the two chapters to split into",
  chapterError("Physics", "Optics").includes("Ray Optics") && chapterError("Physics", "Optics").includes("Wave Optics"),
  chapterError("Physics", "Optics"),
);
check(
  "the refusal asks for one chapter per file",
  /more than one/.test(chapterError("Physics", "Electrostatics")),
  chapterError("Physics", "Electrostatics"),
);
check(
  'an unknown name still gets a plain "did you mean"',
  /Did you mean/.test(chapterError("Physics", "Kinematics of a particle")),
  chapterError("Physics", "Kinematics of a particle"),
);

// docs/CHAPTERS.md is the page an admin reads while preparing a file, and it used
// to call the pre-split unit names official. It is generated from lib/syllabus.ts
// now, so drift fails here instead of misleading the next import.
const chapterDoc = readFileSync(new URL("../docs/CHAPTERS.md", import.meta.url), "utf8");
check(
  "docs/CHAPTERS.md is in step with lib/syllabus.ts",
  chapterDoc.trim() === renderChapterDoc().trim(),
  "run `npm run docs:chapters`",
);

// --- bulk import payload: pasted text, a dropped file, or the API envelope ---
// The admin can drop a .json file now, so the payload reaches `importList` in
// whatever shape the file was saved in. Reading an envelope as "one question"
// used to fail every row with "Invalid subject".
const sampleRow = { id: "CHE-TEST-1", subject: "Chemistry", chapter: "Structure of Atom" };
check("a JSON array is the question list", importList([sampleRow, sampleRow]).length === 2);
check("a lone question object still imports", importList(sampleRow).length === 1);
check(
  'a { "questions": [ … ] } envelope is opened',
  importList({ questions: [sampleRow, sampleRow, sampleRow] }).length === 3,
  importList({ questions: [sampleRow, sampleRow, sampleRow] }).length,
);
const withJunk = importList([sampleRow, null, 42]);
check("junk entries keep their position instead of being dropped", withJunk.length === 3, withJunk.length);
check("a junk entry becomes an empty row the validator can name", Object.keys(withJunk[1]).length === 0, withJunk[1]);
check("an empty file has nothing to import", importList([]).length === 0);
check("a question nested in an array is not mistaken for a question", Object.keys(importList([[sampleRow]])[0]).length === 0);
check('the file-size label reads "900 B"', formatBytes(900) === "900 B", formatBytes(900));
check('the file-size label reads "2 KB"', formatBytes(2048) === "2 KB", formatBytes(2048));
check('the file-size label reads "1.5 MB"', formatBytes(1572864) === "1.5 MB", formatBytes(1572864));

// --- explicit MCQ / integer mix (custom + JEE Main pattern) ---
const typed = generatePaper({ pool, subjects, count: 0, mcq: 6, numerical: 3, mode: "practice", seed: 7 });
const typedMcq = typed.questions.filter((q) => q.type === "MCQ").length;
const typedNum = typed.questions.filter((q) => q.type === "NUMERICAL").length;
check("typed mix keeps MCQs", typedMcq === 6, typedMcq);
check("typed mix keeps integer questions", typedNum === 3, typedNum);
for (const subject of subjects) {
  const mine = typed.questions.filter((q) => q.subject === subject);
  check(`${subject} gets 2 MCQ + 1 integer`, mine.filter((q) => q.type === "MCQ").length === 2 && mine.filter((q) => q.type === "NUMERICAL").length === 1, mine.map((q) => q.type));
}

const jee = generatePaper({ pool, subjects, count: 0, mcq: 60, numerical: 15, mode: "practice", seed: 11 });
check("JEE pattern delivers 75", jee.questions.length === 75, jee.questions.length);
check("JEE pattern: 15 integer questions", jee.questions.filter((q) => q.type === "NUMERICAL").length === 15);
for (const subject of subjects) {
  const mine = jee.questions.filter((q) => q.subject === subject);
  check(`${subject} gets exactly 25 (20 + 5)`, mine.length === 25 && mine.filter((q) => q.type === "NUMERICAL").length === 5, mine.length);
}


// --- display markup: backticks, *italics* and Unicode maths become real formulas ---
const messy =
  "If `\\vec{P} \\times \\vec{Q} = \\vec{Q} \\times \\vec{P}`, the angle between `\\vec{P}` and `\\vec{Q}` is *θ*(0∘<*θ*<360∘). The value of '*θ*' will be ________∘.";
const clean = normalizeMarkup(messy);
check("backtick LaTeX becomes inline maths", clean.includes("$\\vec{P} \\times \\vec{Q} = \\vec{Q} \\times \\vec{P}$"), clean);
check("no backticks survive", !clean.includes("`"), clean);
check("no bare asterisks survive", !clean.includes("*"), clean);
check("theta is typeset", clean.includes("\\theta"), clean);
check("degree symbols are typeset", clean.includes("^{\\circ}"), clean);
check("blank underscores stay text", clean.includes("________$^{\\circ}$"), clean);
check("prose between formulas is kept", clean.startsWith("If $\\vec{P}") && clean.includes("the angle between $\\vec{P}$ and $\\vec{Q}$ is $\\theta"), clean);

check("45° outside maths is typeset", normalizeMarkup("moves at 45° to the x-axis") === "moves at $45^{\\circ}$ to the x-axis");
check("100°C keeps an upright C", normalizeMarkup("Water boils at 100°C") === "Water boils at $100^{\\circ}\\mathrm{C}$");
check("non-LaTeX code span just loses its ticks", normalizeMarkup("value is `5 m/s` today") === "value is 5 m/s today");
check("bold emphasis is left for the renderer", normalizeMarkup("which is **not** correct") === "which is **not** correct");
check("word italics are left for the renderer", normalizeMarkup("the *net* force") === "the *net* force");
check("existing inline maths is untouched", normalizeMarkup("If $x^2 + y^2 = 25$, find r") === "If $x^2 + y^2 = 25$, find r");
check("display maths is untouched", normalizeMarkup("$$\\int_0^1 x\\,dx$$") === "$$\\int_0^1 x\\,dx$$");
check("plain prose is untouched", normalizeMarkup("NaCl dissolves in water. (a) True (b) False") === "NaCl dissolves in water. (a) True (b) False");
check("numbers alone are not turned into maths", normalizeMarkup("The answer is 42.") === "The answer is 42.");
check("empty input is safe", normalizeMarkup("") === "");
check("stray backtick is dropped", normalizeMarkup("see `here") === "see here");
const aligned =
  "Substituting the dimensional formulas of each quantity: \\begin{aligned} \\left[\\frac{dQ}{dt}\\right] &= \\mathrm{ML^2T^{-3}} \\\\ [x] &= \\mathrm{L} \\end{aligned} Substituting these dimensions:";
const wrapped = normalizeMarkup(aligned);
check("a bare aligned block becomes display maths", wrapped.includes("$$\\begin{aligned}"), wrapped);
check("the sentences around it stay text", wrapped.startsWith("Substituting the dimensional formulas"), wrapped);
check("one block, not two", (wrapped.match(/\$\$/g) ?? []).length === 2, wrapped);
check(
  "an already-delimited block is left alone",
  normalizeMarkup("$$\\begin{aligned} a &= b \\end{aligned}$$") === "$$\\begin{aligned} a &= b \\end{aligned}$$",
);

check("units in a formula keep their exponent", normalizeMarkup("area 4 m²") === "area $4 m^{2}$");
check("a comparison joins the numbers around it", normalizeMarkup("2:3 ≤ 1 × 10⁶") === "$2:3 \\le  1 \\times  10^{6}$");
check("a word before a formula is not swallowed", normalizeMarkup("boils at 100°C") === "boils at $100^{\\circ}\\mathrm{C}$");
check("superscript minus stays one exponent", normalizeMarkup("tan⁻¹ μ") === "$tan^{-1} \\mu$");
check("unbalanced bracket stays in the sentence", normalizeMarkup("find a (≤ 2 m/s²)") === "find a $(\\le  2 m/s^{2})$");
check("plain numbers keep their full stop", normalizeMarkup("the answer is 42.") === "the answer is 42.");


// --- worked solutions: render checks and the signature that lets a "correct"
// --- click store the exact text we wrote --------------------------------

const goodSolution =
  "Use $v = u + at$ with $u = 0$, $a = 2\\ \\mathrm{m\\,s^{-2}}$ and $t = 3\\ \\mathrm{s}$.\n\n$$v = 0 + 2 \\times 3 = 6\\ \\mathrm{m\\,s^{-1}}$$\n\nTherefore the speed is $6\\ \\mathrm{m\\,s^{-1}}$.";
check("clean solution passes the render check", latexProblem(goodSolution) === null, latexProblem(goodSolution));
check("markdown image is refused", latexProblem(goodSolution + "\n![figure](http://x/y.png)") === "markdown image");
check(
  "embedded image is refused",
  latexProblem(goodSolution + "\n\\includegraphics[width=4cm]{fig1}") === "embedded image",
);
check("html tag is refused", latexProblem(goodSolution + "\n<img src=\"x.png\">") === "HTML or image tag");
check("unbalanced dollars are refused", latexProblem("Let $x = 2 and stop there. Then $y$ is fine.") !== null);
check("markdown bold is refused", latexProblem("This is **wrong** and long enough to pass.") === "markdown bold");

const secret = "test-secret";
const sig = signSolution("q-1", goodSolution, secret);
check("signature verifies for the text we signed", solutionSignatureValid("q-1", goodSolution, sig, secret));
check(
  "signature survives surrounding whitespace",
  solutionSignatureValid("q-1", `  ${goodSolution}\n`, sig, secret),
);
check("signature rejects edited numbers", !solutionSignatureValid("q-1", goodSolution.replace("6", "7"), sig, secret));
check("signature rejects another question", !solutionSignatureValid("q-2", goodSolution, sig, secret));
check("signature rejects a missing secret", !solutionSignatureValid("q-1", goodSolution, sig, undefined));
check("signature rejects a missing signature", !solutionSignatureValid("q-1", goodSolution, undefined, secret));

// ---- chapter analytics: one column per mock, never added together ---------
function resultOf(
  subject: Subject,
  chapter: string,
  status: QuestionResult["status"],
): QuestionResult {
  return {
    question_id: `${subject}-${chapter}-${Math.random()}`,
    subject,
    chapter,
    concept_cluster: "",
    type: "MCQ",
    difficulty: "Moderate",
    selected_answer: status === "unattempted" ? null : "A",
    correct_answer: "A",
    status,
    marks_awarded: status === "correct" ? 4 : 0,
    year: 2024,
    session: "Session 1",
  } as QuestionResult;
}

function attemptOf(id: string, created: string, results: QuestionResult[]): MockAttempt {
  return {
    id,
    user_id: null,
    title: id,
    is_partial: false,
    total_marks: 0,
    max_marks: 300,
    correct: results.filter((r) => r.status === "correct").length,
    incorrect: results.filter((r) => r.status === "incorrect").length,
    unattempted: results.filter((r) => r.status === "unattempted").length,
    accuracy: 0,
    time_spent_sec: 0,
    subject_scores: {} as MockAttempt["subject_scores"],
    question_results: results,
    created_at: created,
  } as MockAttempt;
}

const mockA = attemptOf("m1", "2026-01-05T00:00:00Z", [
  resultOf("Physics", "Kinematics", "correct"),
  resultOf("Physics", "Kinematics", "incorrect"),
  resultOf("Physics", "Kinematics", "correct"),
  resultOf("Chemistry", "Thermodynamics", "incorrect"),
]);
const mockB = attemptOf("m2", "2026-02-05T00:00:00Z", [
  resultOf("Physics", "Kinematics", "correct"),
  resultOf("Physics", "Kinematics", "correct"),
  resultOf("Physics", "Kinematics", "correct"),
  resultOf("Physics", "Kinematics", "correct"),
  resultOf("Mathematics", "Calculus", "unattempted"),
]);

const series = chapterSeries([mockA, mockB]);
const kinematics = series.find((c) => c.chapter === "Kinematics");
const thermo = series.find((c) => c.chapter === "Thermodynamics");
const calculus = series.find((c) => c.chapter === "Calculus");

check("series keeps one point per mock", kinematics?.points.length === 2);
check(
  "first mock is 2 of 3, not merged with the second",
  kinematics?.points[0]?.correct === 2 && kinematics?.points[0]?.attempted === 3,
  JSON.stringify(kinematics?.points[0]),
);
check(
  "second mock is 4 of 4 on its own",
  kinematics?.points[1]?.correct === 4 && kinematics?.points[1]?.attempted === 4,
  JSON.stringify(kinematics?.points[1]),
);
check("a chapter missing from a mock is a gap, not a zero", thermo?.points[1] === null);
check("two attempts give a trend", kinematics?.delta === 100 - 67, `delta=${kinematics?.delta}`);
check("a single attempt has no trend", thermo?.delta === null);
check("a chapter asked but left blank is not scored", calculus?.latest === null && calculus?.points[0] === null);
check("series lists every chapter once", new Set(series.map((c) => `${c.subject}::${c.chapter}`)).size === series.length);

console.log(failures === 0 ? "\nALL ENGINE TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
