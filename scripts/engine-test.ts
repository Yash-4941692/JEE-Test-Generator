import {
  generatePaper,
  buildMockSelection,
  computeMockAvailability,
  filterPoolByYears,
  selectQuestions,
  type PoolQuestion,
} from "../lib/generator";
import { paperSections, sectionLetter, sectionRangeLabel } from "../lib/sections";
import {
  findMatchingActiveRealMock,
  findSavedRealAttempt,
  findSavedRealPaper,
  isRealPaperTitleForDate,
} from "../lib/real-paper-match";
import { questionIdsSignatureValid, signQuestionIds } from "../lib/question-signature";
import { allowRequest, limitKey } from "../lib/rate-limit";
import { drawPreferringFresh } from "../lib/pool-select";
import {
  MIN_MOCK_QUESTIONS,
  PaperTooSmallError,
  SECONDS_PER_QUESTION,
  buildPaperMock,
  fullestPaper,
  normaliseShift,
  papersBySize,
  parseExamDate,
  summarisePapers,
  type PaperRow,
} from "../lib/exam-paper";
import { describeSchema, validateAgainstSchema } from "../lib/ai/schema";
import {
  __resetArenaModelCache,
  filterAndOrderArenaModels,
  filterAndOrderNvidiaModels,
  filterAndOrderOpenRouterFreeModels,
  filterAndOrderPollinationsModels,
  filterAndOrderRequestyFreeModels,
  isChineseOrRouterArenaModel,
} from "../lib/ai/arena";
import { providerConfigs } from "../lib/ai/config";
import { withTimeout } from "../lib/ai/call";
import { __resetAiState, AiDeadlineError, classifyFailure, generateJson, isDailyQuota, orderProviders } from "../lib/ai/index";
import {
  estimateProviderRestart,
  formatCountdown,
  nextMidnightInTimeZone,
  nextUtcMidnight,
  parseRetryDelayMs,
  summarizeRestart,
} from "../lib/ai/restart";
import { MAX_BATCH_BYTES, MAX_BATCH_ROWS, planBatches } from "../lib/publish-batches";
import { isReadable, issueLabel, issueSummary, stripExamHeader, textIssues } from "../lib/text-quality";
import { activityCounts, filterActivity, mergeActivity, paperEntry, attemptEntry } from "../lib/activity";
import {
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_LABEL,
  feedbackCounts,
  isOpenStatus,
  kindLabel,
  sortFeedback,
  type FeedbackEntry,
  type FeedbackStatus,
} from "../lib/feedback";
import {
  chosenYears,
  excludedYears,
  isAllYears,
  lastNYears,
  toggleYear,
  totalsForYears,
  yearOptions,
  yearOptionsFromPool,
  yearRangeLabel,
  yearsLabel,
} from "../lib/years";
import { summarizeAttempt, answerMatches, evaluateQuestion, isBonusAnswer, marksFor, chapterSeries } from "../lib/scoring";
import { makeQuestionId } from "../lib/question-id";
import { normalizeDifficulty, normalizeQuestionType, readDifficulty, readQuestionDifficulty } from "../lib/question-type";
import { readFileSync } from "node:fs";
import { renderChapterDoc } from "../lib/chapter-doc";
import { formatBytes, importList } from "../lib/bulk-import";
import {
  ALL_CHAPTERS,
  AMBIGUOUS_CHAPTERS,
  LEGACY_CHAPTER_ALIASES,
  OMITTED_CHAPTERS,
  SYLLABUS,
  TEXTBOOK_CHAPTER_ALIASES,
  TOTAL_UNITS,
  canonicalChapter,
  chapterError,
  isAmbiguousChapter,
  isOmittedChapter,
  suggestChapters,
} from "../lib/syllabus";
import { normalizeMarkup } from "../lib/question-markup";
import {
  attachDisplayPunctuation,
  collapseOverEscaped,
  recoverJsonControlEscapes,
  splitMath,
  wrapStrayMath,
} from "../lib/math-segments";
import {
  cleanSolutionText,
  katexProblem,
  latexProblem,
  solutionCompletenessProblem,
  solutionGarbleProblem,
  solutionMarkupProblem,
} from "../lib/solution-latex";
import {
  hasKeyForcing,
  hasScratchpadChatter,
  isCondensedImprovement,
  isTaintedSolution,
  needsCondense,
  needsStoredCondense,
  solutionStyleProblem,
} from "../lib/solution-writer";
import { isAccountWideQuota, supportsVision } from "../lib/ai";
import { signSolution, solutionSignatureValid } from "../lib/solution-signature";
import robots from "../app/robots";
import sitemap from "../app/sitemap";
import { DISALLOWED_ROUTES, INDEXABLE_ROUTES, SITE_URL } from "../lib/site";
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
check("oversized request stops at the 150 ceiling, not at the pool size", tooMany.questions.length === 150, tooMany.questions.length);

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

// --- bonus (withdrawn) questions ---
// 28 rows in the bank carry the literal key "Bonus". Comparing a student's "C"
// against that word marked a correct paper wrong, and the solution checker's
// letter-stripping read "BONUS" as an answer of "B".
check("the word Bonus is recognised as a withdrawal", isBonusAnswer("Bonus") && isBonusAnswer(" BONUS "));
check("dropped/all spellings too", isBonusAnswer("dropped") && isBonusAnswer("All"));
check("a real letter is not a bonus", !isBonusAnswer("B") && !isBonusAnswer("A"));
check("an empty key is not a bonus", !isBonusAnswer("") && !isBonusAnswer(null));

const bonusQuestion: Question = { ...questions[0], id: "bonus-1", type: "MCQ", correct_answer: "Bonus" };
const bonusAnswered = evaluateQuestion(bonusQuestion, "C", "2025_2026");
check("a bonus question gives full marks to any answer", bonusAnswered.marks_awarded === 4, bonusAnswered.marks_awarded);
check("and never marks the student wrong", bonusAnswered.status === "correct", bonusAnswered.status);
check("and is flagged as bonus for the card", bonusAnswered.bonus === true);
const bonusBlank = evaluateQuestion(bonusQuestion, null, "2025_2026");
check("an untouched bonus question still scores full marks", bonusBlank.marks_awarded === 4, bonusBlank.marks_awarded);
check("a dropped question is not 'unattempted' with zero", bonusBlank.status === "correct", bonusBlank.status);

const normalQuestion: Question = { ...questions[0], id: "normal-1", type: "MCQ", correct_answer: "B" };
check("an ordinary question is unaffected", evaluateQuestion(normalQuestion, "A", "2025_2026").marks_awarded === -1);
check("an ordinary question is not flagged bonus", evaluateQuestion(normalQuestion, "B", "2025_2026").bonus === undefined);

const bonusSummary = summarizeAttempt([bonusQuestion, questions[1]], { [bonusQuestion.id]: "D" }, "2025_2026", false);
check("a bonus question counts in the total marks", bonusSummary.total_marks >= 3, bonusSummary.total_marks);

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

// --- chapter list: the source page's names, in its order ---
// The bank is imported from pdf.questions.examgoal.com/past-years/jee/jee-main,
// one chapter PDF at a time, so the names here are the names on those PDFs
// (Physics 31, Chemistry 32, Mathematics 32).
const physics = SYLLABUS.Physics.map((c) => c.name);
const chemistry = SYLLABUS.Chemistry.map((c) => c.name);
const maths = SYLLABUS.Mathematics.map((c) => c.name);

check("Physics has 30 chapters", physics.length === 30, physics.length);
check("Chemistry has 23 chapters", chemistry.length === 23, chemistry.length);
check("Mathematics has 27 chapters", maths.length === 27, maths.length);
check("TOTAL_UNITS matches the list", TOTAL_UNITS === ALL_CHAPTERS.length && TOTAL_UNITS === 80, TOTAL_UNITS);

for (const list of [physics, chemistry, maths]) {
  check("no duplicate chapter name inside a subject", new Set(list).size === list.length);
}
check("every chapter has topics", ALL_CHAPTERS.every((c) => c.topics.length > 0));

// The same title may exist in two subjects (Vector Algebra, Thermodynamics,
// Functions) — that is the source list, not a mistake.
check(
  "Vector Algebra exists in Physics and Mathematics",
  physics.includes("Vector Algebra") && maths.includes("Vector Algebra"),
);
check(
  "Thermodynamics exists in Physics and Chemistry",
  physics.includes("Thermodynamics") && chemistry.includes("Thermodynamics"),
);

// The source page also lists 15 chapters it marks out of syllabus. They are not
// chapter names here, and the rejection says so rather than looking like a typo.
for (const [subject, names] of Object.entries(OMITTED_CHAPTERS) as Array<[Subject, string[]]>) {
  check(`${subject} lists its out-of-syllabus names`, names.length > 0, names.length);
  for (const name of names) {
    check(`"${name}" is not a ${subject} chapter`, !SYLLABUS[subject].some((c) => c.name === name));
    check(`"${name}" is refused`, canonicalChapter(subject, name) === null, canonicalChapter(subject, name));
    check(`"${name}" is reported as out of syllabus`, isOmittedChapter(subject, name));
    check(
      `"${name}" explains itself in one line`,
      /not part of the .+ syllabus/.test(chapterError(subject, name)),
      chapterError(subject, name),
    );
  }
}
const omittedCount = Object.values(OMITTED_CHAPTERS).reduce((total, names) => total + names.length, 0);
check("15 out-of-syllabus chapters are omitted", omittedCount === 15, omittedCount);
check("80 + 15 is the 95-name source list", TOTAL_UNITS + omittedCount === 95);

// The old vocabulary must be gone from the chapter list itself.
for (const gone of ["Kinematics", "Oscillations", "Ray Optics", "Atoms", "Nuclei", "Electric Charges and Fields", "Semiconductors", "Moving Charges and Magnetism", "Conic Sections", "Integral Calculus", "Three Dimensional Geometry", "Some Basic Concepts in Chemistry", "Atomic Structure", "Classification of Elements and Periodicity in Properties"]) {
  check('old chapter "' + gone + '" is gone', !ALL_CHAPTERS.some((c) => c.chapter === gone));
}
for (const present of ["Units & Measurements", "Motion in a Plane", "Center of Mass and Collision", "Simple Harmonic Motion", "Electrostatics", "Capacitor", "Magnetic Effect of Current", "Geometrical Optics", "Atoms and Nuclei", "Dual Nature of Radiation", "Semiconductor", "Structure of Atom", "Chemical Equilibrium", "Ionic Equilibrium", "Periodic Table & Periodicity", "d and f Block Elements", "Basics of Organic Chemistry", "Haloalkanes and Haloarenes", "Compounds Containing Nitrogen", "Sets and Relations", "Quadratic Equation and Inequalities", "Matrices and Determinants", "3D Geometry", "Complex Numbers", "Straight Lines and Pair of Straight Lines", "Parabola", "Ellipse", "Hyperbola", "Functions", "Limits, Continuity and Differentiability", "Indefinite Integrals", "Definite Integration", "Area Under The Curves"]) {
  check('chapter "' + present + '" exists', ALL_CHAPTERS.some((c) => c.chapter === present));
}

// --- old names still import (they are aliases now, not chapters) ---
const renamed: Array<[Subject, string, string]> = [
  ["Physics", "Units and Measurements", "Units & Measurements"],
  ["Physics", "Oscillations", "Simple Harmonic Motion"],
  ["Physics", "Electric Charges and Fields", "Electrostatics"],
  ["Physics", "Electrostatic Potential and Capacitance", "Electrostatics"],
  ["Physics", "Atoms", "Atoms and Nuclei"],
  ["Physics", "Nuclei", "Atoms and Nuclei"],
  ["Physics", "Semiconductors", "Semiconductor"],
  ["Physics", "Electronic Devices", "Semiconductor"],
  ["Physics", "Ray Optics", "Geometrical Optics"],
  ["Physics", "Moving Charges and Magnetism", "Magnetic Effect of Current"],
  ["Physics", "Magnetism and Matter", "Magnetic Properties of Matter"],
  ["Physics", "Work Energy and Power", "Work Power & Energy"],
  ["Chemistry", "Atomic Structure", "Structure of Atom"],
  ["Chemistry", "Structure of Atom", "Structure of Atom"],
  ["Chemistry", "Structure of the Atom", "Structure of Atom"],
  ["Chemistry", "Some Basic Concepts in Chemistry", "Some Basic Concepts of Chemistry"],
  ["Chemistry", "Chemical Bonding", "Chemical Bonding & Molecular Structure"],
  ["Chemistry", "The d- and f-Block Elements", "d and f Block Elements"],
  ["Chemistry", "The p-Block Elements", "p-Block Elements"],
  ["Chemistry", "Chemical Kinetics", "Chemical Kinetics and Nuclear Chemistry"],
  ["Chemistry", "Classification of Elements and Periodicity in Properties", "Periodic Table & Periodicity"],
  ["Chemistry", "Principles Related to Practical Chemistry", "Salt Analysis"],
  ["Chemistry", "Basic Principles of Organic Chemistry", "Basics of Organic Chemistry"],
  ["Chemistry", "Organic Chemistry: Some Basic Principles and Techniques", "Basics of Organic Chemistry"],
  ["Chemistry", "Organic Compounds Containing Halogens", "Haloalkanes and Haloarenes"],
  ["Chemistry", "Organic Compounds Containing Nitrogen", "Compounds Containing Nitrogen"],
  ["Chemistry", "Amines", "Compounds Containing Nitrogen"],
  ["Mathematics", "Sets", "Sets and Relations"],
  ["Mathematics", "Matrices", "Matrices and Determinants"],
  ["Mathematics", "Determinants", "Matrices and Determinants"],
  ["Mathematics", "Three Dimensional Geometry", "3D Geometry"],
  ["Mathematics", "Trigonometric Ratios and Identities", "Trigonometric Ratio and Identities"],
  ["Mathematics", "trigonometric-ratio-and-identites", "Trigonometric Ratio and Identities"],
  ["Mathematics", "Trigonometric Functions", "Trigonometric Ratio and Identities"],
  ["Mathematics", "Limits and Derivatives", "Limits, Continuity and Differentiability"],
];
for (const [subject, written, stored] of renamed) {
  const got = canonicalChapter(subject, written);
  check('"' + written + '" imports as ' + stored, got === stored, got);
}

// Every alias has to point at a chapter that exists, or the import is accepted
// and then has nowhere to go.
for (const subject of subjects) {
  for (const table of [LEGACY_CHAPTER_ALIASES[subject], TEXTBOOK_CHAPTER_ALIASES[subject]]) {
    for (const [written, stored] of Object.entries(table)) {
      check(
        'alias "' + written + '" ->"' + stored + '" is a real ' + subject + ' chapter',
        SYLLABUS[subject].some((c) => c.name === stored),
        stored,
      );
    }
  }
}

// A name that covers more than one chapter is refused, and the message says
// which chapters the file has to be split into.
const twoChapters: Array<[Subject, string, number]> = [
  ["Physics", "Kinematics", 3],
  ["Physics", "Optics", 2],
  ["Physics", "Oscillations and Waves", 2],
  ["Physics", "Magnetic Effects of Current and Magnetism", 2],
  ["Chemistry", "Equilibrium", 2],
  ["Chemistry", "Redox Reactions and Electrochemistry", 2],
  ["Chemistry", "Organic Compounds Containing Oxygen", 2],
  ["Mathematics", "Trigonometry", 2],
  ["Mathematics", "Conic Sections", 3],
  ["Mathematics", "Integral Calculus", 3],
  ["Mathematics", "Relations and Functions", 2],
  ["Mathematics", "Complex Numbers and Quadratic Equations", 2],
];
for (const [subject, written, parts] of twoChapters) {
  const got = canonicalChapter(subject, written);
  check('"' + written + '" is refused, not guessed', got === null, got);
  check('"' + written + '" is reported as covering ' + parts + ' chapters', isAmbiguousChapter(subject, written));
  check(
    '"' + written + '" names all ' + parts + ' chapters in its message',
    (chapterError(subject, written).match(/,|\(/g) ?? []).length > 0 && chapterError(subject, written).includes("more than one"),
    chapterError(subject, written),
  );
}

for (const subject of subjects) {
  for (const [written, parts] of Object.entries(AMBIGUOUS_CHAPTERS[subject])) {
    check(
      '"' + written + '" names only real ' + subject + ' chapters',
      parts.every((part) => SYLLABUS[subject].some((c) => c.name === part)),
      parts,
    );
    check('"' + written + '" covers at least two chapters', parts.length >= 2, parts.length);
  }
}

check(
  "Kinematics names its three chapters",
  chapterError("Physics", "Kinematics").includes("Motion in a Straight Line") &&
    chapterError("Physics", "Kinematics").includes("Motion in a Plane") &&
    chapterError("Physics", "Kinematics").includes("Vector Algebra"),
  chapterError("Physics", "Kinematics"),
);
check(
  "an unknown name still gets a plain \"did you mean\"",
  /Did you mean/.test(chapterError("Physics", "Quantum Field Theory")),
  chapterError("Physics", "Quantum Field Theory"),
);
check(
  "suggestions survive a plural",
  suggestChapters("Chemistry", "Structure of Atoms").includes("Structure of Atom"),
  suggestChapters("Chemistry", "Structure of Atoms"),
);

// docs/CHAPTERS.md is the page an admin reads while preparing a file. It is
// generated from lib/syllabus.ts, so drift fails here.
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


// --- year filter: papers and mocks draw only from the years the student chose ---
const yearsPool = makePool();
check("no filter keeps the whole pool", filterPoolByYears(yearsPool, undefined).length === yearsPool.length);
check("an empty list means every year, not none", filterPoolByYears(yearsPool, []).length === yearsPool.length);
const onlyLate = filterPoolByYears(yearsPool, [2021, 2022]);
check("filter keeps only the chosen years", onlyLate.length > 0 && onlyLate.every((q) => q.year === 2021 || q.year === 2022), onlyLate.length);

const latePaper = generatePaper({ pool: yearsPool, subjects, count: 30, mode: "practice", years: [2020, 2021], seed: 9 });
check("a paper honours the year filter", latePaper.questions.every((q) => q.year === 2020 || q.year === 2021), [
  ...new Set(latePaper.questions.map((q) => q.year)),
]);
check("a paper still fills when the years allow it", latePaper.delivered === 30, latePaper.delivered);

// Three years × 24 questions per subject (120 / 5 years worth in this fixture) is
// not enough for 75, so the shortfall has to be reported rather than papered over.
const thinYears = generatePaper({ pool: yearsPool, subjects, count: 400, mode: "practice", years: [2019], seed: 4 });
check("a narrow year filter shortens the paper", thinYears.delivered < 150 && thinYears.delivered > 0, thinYears.delivered);
check(
  "the shortfall is reported, not hidden",
  thinYears.shortfall === thinYears.requested - thinYears.delivered,
  { requested: thinYears.requested, delivered: thinYears.delivered, shortfall: thinYears.shortfall },
);
// Nobody can walk away with the bank: 400 asked for, 150 is the ceiling.
check("a huge request is capped at 150", thinYears.requested === 150, thinYears.requested);
// The owner is not a student: their ceiling is whatever they ask for.
const fatPoolOwnerCheck = generatePaper({ pool: makePool(4000), subjects, count: 400, mode: "practice", seed: 13, cap: Number.POSITIVE_INFINITY });
check("the owner's ceiling is lifted", fatPoolOwnerCheck.delivered === 400, fatPoolOwnerCheck.delivered);
check(
  "and without it the same request stops at 150",
  generatePaper({ pool: makePool(4000), subjects, count: 400, mode: "practice", seed: 13 }).delivered === 150,
);

// A second paper on the same chapters must not be the first paper again.
{
  const scope = makePool(15).slice(0, 40).map((q) => ({ id: q.id }));
  const seen = new Set(scope.slice(0, 10).map((q) => q.id));
  const fakeDraw = (pool: { id: string }[]) => ({
    questions: pool.slice(0, 20),
    delivered: Math.min(20, pool.length),
  });

  const fresh = drawPreferringFresh(scope, seen, 20, fakeDraw);
  check("a repeat draw prefers unseen questions", fresh.reused === 0 && fresh.avoided === 10, fresh.reused);
  check("and it still fills the paper", fresh.selection.delivered === 20, fresh.selection.delivered);

  // A tiny scope cannot fill 20 without touching what was already used.
  const tiny = makePool(15).slice(0, 10).map((q) => ({ id: q.id }));
  const tight = drawPreferringFresh(tiny, new Set(tiny.slice(0, 8).map((q) => q.id)), 10, fakeDraw);
  check("a starved scope repeats rather than shortchanging", tight.selection.delivered === 10, tight.selection.delivered);
  check("and it admits how many were repeats", tight.reused === 8, tight.reused);
}

// A 300-question chapter file is 5 MB; one request of 5 MB is refused by the
// platform (413) before the route ever runs. It has to go up in batches.
{
  const filler = "x".repeat(900);
  const big = Array.from({ length: 303 }, (_, i) => ({ id: `Q-${i}`, statement_latex: `${i}-${filler}` }));
  const batches = planBatches(big);
  const flattened = batches.flatMap((b) => b.rows.map((r) => r.id));

  check("a 5 MB file is cut into several batches", batches.length > 1, batches.length);
  check("no row is lost or reordered", flattened.join(",") === big.map((r) => r.id).join(","));
  check("every batch stays under the row ceiling", batches.every((b) => b.rows.length <= MAX_BATCH_ROWS));
  check(
    "every batch stays under the byte ceiling",
    batches.every((b) => JSON.stringify(b.rows).length <= MAX_BATCH_BYTES),
    Math.max(...batches.map((b) => JSON.stringify(b.rows).length)),
  );
  check(
    "offsets point at each batch's first row",
    batches.every((b) => b.offset === big.findIndex((r) => r.id === b.rows[0].id)),
  );

  // One absurd row still has to travel, alone, rather than split.
  const huge = planBatches([{ id: "a" }, { id: "b", blob: "y".repeat(MAX_BATCH_BYTES * 2) }, { id: "c" }]);
  check("an oversized row gets a batch to itself", huge.length === 3 && huge[1].rows.length === 1, huge.length);
}

// One AI contract for every provider, and a list that survives one of them dying.
{
  const schema = {
    type: "OBJECT",
    properties: { solution_latex: { type: "STRING" }, final_answer: { type: "STRING" } },
    required: ["solution_latex", "final_answer"],
  };

  const words = describeSchema(schema);
  check("the contract names both keys", words.includes('"solution_latex"') && words.includes('"final_answer"'));
  check("and says it is JSON only", /JSON object/i.test(words));

  check(
    "a good answer passes the contract",
    validateAgainstSchema({ solution_latex: "x", final_answer: "B" }, schema) === null,
  );
  check("a missing key is caught", validateAgainstSchema({ solution_latex: "x" }, schema) === "missing \"final_answer\"");
  check("an empty key is caught", validateAgainstSchema({ solution_latex: "x", final_answer: "  " }, schema) !== null);
  check(
    "a wrong type is caught",
    validateAgainstSchema({ solution_latex: 5, final_answer: "B" }, schema)?.includes("should be string") === true,
  );

  check("a 429 is a quota failure", classifyFailure({ status: 429, message: "nope" }) === "quota");
  check("a retired model is a model failure", classifyFailure({ status: 404 }) === "model");
  check("a bad key is an auth failure", classifyFailure({ status: 401 }) === "auth");
  check("a 503 is transient", classifyFailure({ status: 503 }) === "transient");
  check("a timeout is transient", classifyFailure(new Error("ETIMEDOUT")) === "transient");
  // A refused account is not a retired model: these three used to be
  // indistinguishable, which is why a whole evening of solutions failed.
  check(
    "OpenRouter's data-policy 404 is a policy failure, not a dead model",
    classifyFailure({
      status: 404,
      message: "No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy",
    }) === "policy",
  );
  check("a retired model id is still a model failure", classifyFailure({ status: 404, message: "model not found" }) === "model");
  check("Mistral's 402 (plan has no API access) is an auth failure", classifyFailure({ status: 402 }) === "auth");
  check("no credits is an auth failure", classifyFailure(new Error("insufficient credit")) === "auth");
  check(
    "a per-day Gemini cap is recognised as daily",
    isDailyQuota(new Error("429 RESOURCE_EXHAUSTED quota exceeded, limit: 250, PerDay")) === true,
  );
  check("a per-minute cap is not daily", isDailyQuota(new Error("429 rate limit, 15 RPM")) === false);

  const make = (id: string) => ({ id, label: id, kind: "openai" as const, apiKey: "k", baseUrl: "u", models: ["m"] });
  const list = [make("a"), make("b"), make("c")];
  const now = 1_000_000;
  const cooling = new Map([["a", now + 30_000], ["b", now + 5_000]]);
  const order = orderProviders(list, now, (id) => cooling.get(id) ?? 0).map((p) => p.id);
  check("a healthy provider is tried before a resting one", order.join(",") === "c,b,a", order.join(","));

  // "Use the one that works": once a provider has answered, it leads — otherwise
  // every question of a batch pays for a provider that is out of quota.
  const afterSuccess = orderProviders(list, now, () => 0, (id) => (id === "b" ? now - 1_000 : 0)).map((p) => p.id);
  check("the provider that answered last is tried first", afterSuccess[0] === "b", afterSuccess.join(","));
  const noneYet = orderProviders(list, now, () => 0, () => 0).map((p) => p.id);
  check("with no history the configured order is kept", noneYet.join(",") === "a,b,c", noneYet.join(","));
  const staleBeatsNever = orderProviders(list, now, () => 0, (id) => (id === "a" ? 5 : id === "c" ? 9 : 0)).map((p) => p.id);
  check("the most recent success wins, not the first in the list", staleBeatsNever.join(",") === "c,a,b", staleBeatsNever.join(","));

  // Result-driven ordering: proven healthy providers (strikes=0, lastOkAt>0) lead
  // before fresh/untried providers, which lead before any provider that has had
  // recent errors, which lead before demoted (>=10) and resting providers.
  const failingDropped = orderProviders(
    list,
    now,
    () => 0,
    (id) => (id === "a" ? 100 : 1),
    (id) => (id === "a" ? 1 : 0),
  ).map((p) => p.id);
  check("a recent failure drops behind healthy working providers", failingDropped[0] === "b", failingDropped.join(","));

  const freshBeforeFailing = orderProviders(
    list,
    now,
    () => 0,
    (id) => (id === "a" ? 100 : 0),
    (id) => (id === "a" ? 2 : 0),
  ).map((p) => p.id);
  check("a fresh untried provider is tried before one that just failed", freshBeforeFailing[0] === "b", freshBeforeFailing.join(","));

  const tenStrikes = orderProviders(list, now, () => 0, (id) => (id === "a" ? 100 : 1), (id) => (id === "a" ? 10 : 0)).map((p) => p.id);
  check("ten errors in a row put it last, even with the freshest success", tenStrikes[2] === "a", tenStrikes.join(","));
  check("a demoted provider is still in the chain, not dropped", tenStrikes.length === 3, String(tenStrikes.length));
  const twoDemoted = orderProviders(list, now, () => 0, () => 0, (id) => (id === "a" ? 40 : id === "b" ? 12 : 0)).map((p) => p.id);
  check("fewer strikes is reached sooner among demoted ones", twoDemoted.join(",") === "c,b,a", twoDemoted.join(","));
  // Resting is a known state for the next minute; demoted is a suspicion. The
  // suspicion is worth one attempt before the certainty, so resting goes last.
  const restingLast = orderProviders(list, now, (id) => (id === "c" ? now + 1 : 0), () => 0, (id) => (id === "b" ? 20 : 0)).map((p) => p.id);
  check("a resting provider is tried after a demoted one", restingLast.join(",") === "a,b,c", restingLast.join(","));

  // Configuration: only providers with a key exist, order comes from env.
  const env = { GEMINI_API_KEY: "g", GROQ_API_KEY: "q", AI_PROVIDER_ORDER: "groq,gemini" } as unknown as NodeJS.ProcessEnv;
  const configured = providerConfigs(env);
  check("only keyed providers are configured", configured.map((p) => p.id).join(",") === "groq,gemini", configured.map((p) => p.id).join(","));
  check("gemini keeps its key from GEMINI_API_KEY", configured[1].apiKey === "g");
  check("a provider can be pointed elsewhere", providerConfigs({ ...env, GROQ_BASE_URL: "https://x.test/v1/" } as unknown as NodeJS.ProcessEnv)[0].baseUrl === "https://x.test/v1");
  const pinned = providerConfigs({ ...env, GROQ_MODEL: "a, b" } as unknown as NodeJS.ProcessEnv)[0].models;
  check("models can be preferred per provider", pinned.slice(0, 2).join("|") === "a|b", pinned.join("|"));
  check(
    "pinning a model keeps the built-in fallbacks behind it",
    pinned.length > 2 &&
      pinned.slice(2).includes("openai/gpt-oss-120b") &&
      pinned.slice(2).includes("openai/gpt-oss-20b"),
    pinned.join("|"),
  );
  // The chain's shape is a decision, so it is asserted: Groq leads because it has
  // the largest free daily allowance of the four, and OpenRouter's defaults are
  // pinned free ids that are not Chinese — the random `openrouter/free` router
  // can land on a Chinese host and is deliberately not what we ask for.
  const natural = providerConfigs({ GEMINI_API_KEY: "g", GROQ_API_KEY: "q", OPENROUTER_API_KEY: "o" } as unknown as NodeJS.ProcessEnv);
  check("the default order starts with Groq", natural[0].id === "groq", natural.map((p) => p.id).join(","));
  check("Groq's default models are the ones it still serves", natural[0].models[0] === "openai/gpt-oss-120b", natural[0].models.join("|"));
  // Mistral and Cerebras are out while the owner stays on free tiers: their free
  // API access is gone, so they are not "one more fallback", they are a wasted
  // call per request. Both come back with <ID>_ENABLED=1.
  const paidKeys = {
    GEMINI_API_KEY: "g",
    GROQ_API_KEY: "q",
    OPENROUTER_API_KEY: "o",
    MISTRAL_API_KEY: "m",
    CEREBRAS_API_KEY: "c",
  } as unknown as NodeJS.ProcessEnv;
  check(
    "Mistral and Cerebras stay out of the chain by default",
    providerConfigs(paidKeys).every((provider) => provider.id !== "mistral" && provider.id !== "cerebras"),
    providerConfigs(paidKeys).map((provider) => provider.id).join(","),
  );
  check(
    "Mistral comes back when asked for by name",
    providerConfigs({ ...paidKeys, MISTRAL_ENABLED: "1" } as unknown as NodeJS.ProcessEnv).some(
      (provider) => provider.id === "mistral",
    ),
  );
  check(
    "Cerebras comes back when asked for by name",
    providerConfigs({ ...paidKeys, AI_PROVIDER_ORDER: "groq,cerebras" } as unknown as NodeJS.ProcessEnv).some(
      (provider) => provider.id === "cerebras",
    ),
  );
  // Cloudflare puts the account id inside the URL; without it there is no provider.
  check(
    "a templated base url needs its variable",
    providerConfigs({ CLOUDFLARE_API_TOKEN: "t" } as unknown as NodeJS.ProcessEnv).every(
      (provider) => provider.id !== "cloudflare",
    ),
  );
  const cloudflare = providerConfigs({
    CLOUDFLARE_API_TOKEN: "t",
    CLOUDFLARE_ACCOUNT_ID: "acc123",
  } as unknown as NodeJS.ProcessEnv).find((provider) => provider.id === "cloudflare");
  check(
    "a templated base url is filled in, and its trailing slash dropped",
    cloudflare?.baseUrl === "https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1",
    cloudflare?.baseUrl,
  );

  const openrouter = natural.find((provider) => provider.id === "openrouter");
  check(
    "OpenRouter defaults are pinned free ids, not the random router",
    openrouter?.models.every((model) => model.endsWith(":free")) === true,
    openrouter?.models.join("|"),
  );
  check(
    "no Chinese vendor is in the OpenRouter defaults",
    openrouter?.models.every((model) => !/deepseek|qwen|glm|minimax|kimi|moonshot/i.test(model)) === true,
    openrouter?.models.join("|"),
  );

  const pinnedKnown = providerConfigs({ ...env, GEMINI_MODEL: "gemini-2.5-flash" } as unknown as NodeJS.ProcessEnv)[1].models;
  check(
    "a pinned model already in the list is not repeated",
    pinnedKnown[0] === "gemini-2.5-flash" && pinnedKnown.filter((m) => m === "gemini-2.5-flash").length === 1,
    pinnedKnown.join("|"),
  );

  // Free AI providers + vision support across Groq, NVIDIA NIM & Cloudflare (GitHub Models & SambaNova sidelined unless opted in).
  const freeAll = providerConfigs({
    GROQ_API_KEY: "q",
    GITHUB_MODELS_TOKEN: "gh",
    SAMBANOVA_API_KEY: "sb",
    NVIDIA_NIM_API_KEY: "nv",
    CLOUDFLARE_API_TOKEN: "cf",
    CLOUDFLARE_ACCOUNT_ID: "acc",
  } as unknown as NodeJS.ProcessEnv);
  check(
    "retired GitHub Models and paid SambaNova stay sidelined by default",
    !freeAll.some((p) => p.id === "github") && !freeAll.some((p) => p.id === "sambanova"),
    freeAll.map((p) => p.id).join(","),
  );
  const githubOptIn = providerConfigs({
    GITHUB_MODELS_TOKEN: "gh",
    GITHUB_ENABLED: "1",
  } as unknown as NodeJS.ProcessEnv);
  check(
    "GitHub Models still activates when explicitly opted in with GITHUB_ENABLED=1",
    githubOptIn.some((p) => p.id === "github" && p.models.some((m) => supportsVision("github", m))),
  );
  for (const id of ["nvidia", "cloudflare"]) {
    const provider = freeAll.find((p) => p.id === id);
    check(
      `${id} includes at least one vision-capable model`,
      Boolean(provider && provider.models.some((m) => supportsVision(id, m))),
      provider?.models.join("|"),
    );
  }
  const sambaOptIn = providerConfigs({
    SAMBANOVA_API_KEY: "sb",
    SAMBANOVA_ENABLED: "1",
  } as unknown as NodeJS.ProcessEnv).find((p) => p.id === "sambanova");
  check(
    "sambanova activates when SAMBANOVA_ENABLED=1 and stays text-only on free model ids",
    Boolean(sambaOptIn && sambaOptIn.models.every((m) => !supportsVision("sambanova", m))),
    sambaOptIn?.models.join("|"),
  );
  const groqFree = freeAll.find((p) => p.id === "groq");
  check(
    "groq stays text-only so diagram runs do not hit retired 404 Llama models",
    Boolean(groqFree && groqFree.models.every((m) => !supportsVision("groq", m))),
    groqFree?.models.join("|"),
  );
}

const fatPool = makePool(4000);
const greedy = generatePaper({ pool: fatPool, subjects, count: 4000, mode: "practice", seed: 11 });
check("the cap holds even when the pool is deep", greedy.delivered === 150 && greedy.questions.length === 150, greedy.delivered);
const greedyTyped = generatePaper({ pool: fatPool, subjects, count: 600, mcq: 300, numerical: 300, mode: "practice", seed: 12 });
check(
  "a typed request is capped too, without losing its sections",
  greedyTyped.questions.length === 150 &&
    greedyTyped.questions.some((q) => q.type === "MCQ") &&
    greedyTyped.questions.some((q) => q.type === "NUMERICAL"),
  greedyTyped.questions.length,
);
check("a year nobody wrote questions in yields nothing", generatePaper({ pool: yearsPool, subjects, count: 10, mode: "practice", years: [1999] }).delivered === 0);

const mockYears = buildMockSelection(yearsPool, subjects, { allowPartial: true, years: [2020], seed: 2 });
check("the mock honours the year filter", mockYears.questions.length > 0 && mockYears.questions.every((q) => q.year === 2020), [
  ...new Set(mockYears.questions.map((q) => q.year)),
]);
check("a one-year mock cannot be a full 75-question paper", mockYears.canLaunchFull === false && mockYears.isPartial, mockYears.questions.length);
check(
  "mock availability is measured on the filtered pool",
  mockYears.availability.every((a) => a.mcqAvailable <= yearsPool.filter((q) => q.subject === a.subject && q.year === 2020).length),
);

// --- year picker helpers (`lib/years.ts`) ---
const yearRows = [
  { subject: "Physics" as const, chapter: "A", year: 2020, total: 5, mcq: 3, numerical: 2 },
  { subject: "Physics" as const, chapter: "A", year: 2022, total: 7, mcq: 5, numerical: 2 },
  { subject: "Chemistry" as const, chapter: "B", year: 2022, total: 4, mcq: 4, numerical: 0 },
  { subject: "Mathematics" as const, chapter: "C", year: 2024, total: 9, mcq: 9, numerical: 0 },
];
const options = yearOptions(yearRows, ["Physics::A", "Chemistry::B"]);
check("only years of the chapters in scope are offered", options.map((o) => o.year).join(",") === "2022,2020", options.map((o) => o.year));
check("a year sums every chapter in scope", options.find((o) => o.year === 2022)!.total === 11, options[0]);
check("the picker offers years newest first", options[0].year === 2022);

check("no selection means all years", isAllYears(null, options));
check("an empty selection means all years", isAllYears([], options));
check("choosing every year counts as all years", isAllYears([2020, 2022], options));
check("one year off is not all years", !isAllYears([2022], options));
check("chosen years read oldest first", chosenYears([2022, 2020], options).join(",") === "2020,2022");
check("totals follow the chosen years", totalsForYears(options, [2022]).total === 11, totalsForYears(options, [2022]));
check("all-year totals include everything in scope", totalsForYears(options, null).total === 16, totalsForYears(options, null));
check("switching a year off starts from all years", toggleYear(null, 2020, options).join(",") === "2022");
check("switching it back on restores it", toggleYear([2022], 2020, options).join(",") === "2020,2022");
check("presets take the newest years", lastNYears(options, 1).join(",") === "2022", lastNYears(options, 1));
check("excluded years are what is left off", excludedYears(options, [2022]).join(",") === "2020");
check("a run of years reads as a range", yearRangeLabel([2019, 2020, 2021, 2022]) === "2019–2022", yearRangeLabel([2019, 2020, 2021, 2022]));
check("a two-year run reads as a pair, not a range", yearRangeLabel([2019, 2020]) === "2019, 2020", yearRangeLabel([2019, 2020]));
check("gaps become ranges", yearRangeLabel([2002, 2003, 2004, 2011, 2019, 2020, 2021]) === "2002–2004, 2011, 2019–2021", yearRangeLabel([2002, 2003, 2004, 2011, 2019, 2020, 2021]));
check('all years is labelled "All 2 years"', yearsLabel(options, null) === "All 2 years", yearsLabel(options, null));
check("a chosen span is labelled with its length", yearsLabel(options, [2020]) === "2020", yearsLabel(options, [2020]));

const poolYears = yearOptionsFromPool(yearsPool);
check("years can be read off a loaded pool", poolYears.length === 9 && poolYears[0].year === 2023, poolYears.map((y) => y.year));
check("the pool's own totals match its rows", poolYears.reduce((acc, y) => acc + y.total, 0) === yearsPool.length);

// --- paper sections: Section A Physics / B Chemistry / C Mathematics ---
const sectionItems = [
  { subject: "Chemistry" as const },
  { subject: "Physics" as const },
  { subject: "Mathematics" as const },
  { subject: "Physics" as const },
];
const sectioned = paperSections(sectionItems);
check("a paper is split into one section per subject", sectioned.length === 3, sectioned.map((x) => x.subject));
check("sections run in exam order", sectioned.map((x) => x.subject).join(",") === "Physics,Chemistry,Mathematics");
check("sections are lettered A, B, C", sectioned.map((x) => x.letter).join("") === "ABC");
check("each section keeps its own questions", sectioned[0].items.length === 2 && sectioned[1].items.length === 1 && sectioned[2].items.length === 1, sectioned.map((x) => x.items.length));
check(
  "numbering runs straight through the paper",
  sectioned.map((x) => x.firstNumber).join(",") === "1,3,4",
  sectioned.map((x) => x.firstNumber),
);
check('ranges read "Q1–Q2" then "Q3"', sectionRangeLabel(sectioned[0]) === "Q1–Q2" && sectionRangeLabel(sectioned[1]) === "Q3", [
  sectionRangeLabel(sectioned[0]),
  sectionRangeLabel(sectioned[1]),
]);
check('a one-question paper section reads "Q1"', sectionRangeLabel(paperSections([{ subject: "Physics" }])[0]) === "Q1");

const physicsOnly = paperSections([{ subject: "Physics" }, { subject: "Physics" }]);
check("a single-subject paper is Section A alone", physicsOnly.length === 1 && physicsOnly[0].letter === "A", physicsOnly.map((x) => x.letter));
check("no empty sections are shown", paperSections([]).length === 0);

const odd = paperSections([{ subject: "Mathematics" as const }, { subject: "Biology" as any }]);
check(
  "an unexpected subject still gets a section, at the end",
  odd.length === 2 && String(odd[1].subject) === "Biology" && odd[1].letter === "B",
  odd.map((x) => `${x.letter}:${x.subject}`).join(","),
);
check("the letter helper goes past Z without folding", sectionLetter(26) === "[", sectionLetter(26));

// --- activity: papers and mocks in one list, newest first ---
const madeAt = (iso: string) => iso;
const paperA = {
  id: "p-old",
  user_id: null,
  title: "Practice Paper · Physics",
  mode: "practice",
  subject_scope: "Physics",
  question_ids: ["a", "b", "c"],
  created_at: madeAt("2026-12-01T09:00:00.000Z"),
};
const paperB = { ...paperA, id: "p-new", title: "Challenge Paper · Combined PCM", question_ids: ["a"], created_at: madeAt("2026-12-10T09:00:00.000Z") };
const mockNew = {
  id: "m-new",
  user_id: null,
  title: "Sunday Full-Length Mock · 75 Q",
  is_partial: false,
  total_marks: 212,
  max_marks: 300,
  correct: 55,
  incorrect: 18,
  unattempted: 2,
  accuracy: 75,
  time_spent_sec: 9000,
  subject_scores: {},
  question_results: [],
  created_at: madeAt("2026-12-11T09:00:00.000Z"),
} as MockAttempt;

const feed = mergeActivity([paperA, paperB] as never, [mockNew]);
check("activity merges papers and mocks", feed.length === 3, feed.length);
check("activity is newest first across both kinds", feed.map((e) => e.id).join(",") === "m-new,p-new,p-old", feed.map((e) => e.id));
check("papers and mocks are told apart", feed.filter((e) => e.kind === "paper").length === 2 && feed.filter((e) => e.kind === "mock").length === 1);
check("a paper shows its question count and scope", (() => {
  const entry = paperEntry(paperA as never);
  return entry.detail === "3 questions" && entry.sub === "Physics" && entry.href === "/paper/p-old";
})(), paperEntry(paperA as never));
check("a mock shows its marks and accuracy", (() => {
  const entry = attemptEntry(mockNew);
  return entry.detail === "212/300 marks" && entry.sub.includes("75%") && entry.href === "/mock/report/m-new";
})(), attemptEntry(mockNew));
check("a one-question paper reads singular", paperEntry({ ...paperB, question_ids: ["a"] } as never).detail === "1 question");
check("an unparseable date sorts last instead of breaking", mergeActivity([{ ...paperA, created_at: "not a date" }] as never, [mockNew])[0].id === "m-new");
check("filters isolate one kind", filterActivity(feed, "mock").length === 1 && filterActivity(feed, "paper").length === 2 && filterActivity(feed, "all").length === 3);
check("filter counts match the list", (() => {
  const counts = activityCounts(feed);
  return counts.all === 3 && counts.paper === 2 && counts.mock === 1;
})(), activityCounts(feed));

// --- feedback: the four kinds, the five triage states, the inbox counts ---
check("there are exactly five triage states", FEEDBACK_STATUSES.join(",") === "new,in_progress,done,unresolved,not_required", FEEDBACK_STATUSES.join(","));
check("every state has a label", FEEDBACK_STATUSES.every((s) => (FEEDBACK_STATUS_LABEL[s] ?? "").length > 0));
check("labels read the way the owner asked", (() => {
  const labels = FEEDBACK_STATUSES.map((s) => FEEDBACK_STATUS_LABEL[s]);
  return labels.includes("On it") && labels.includes("Done") && labels.includes("Unresolved") && labels.includes("Not required");
})(), FEEDBACK_STATUSES.map((s) => FEEDBACK_STATUS_LABEL[s]).join(" / "));
check("open states are the ones still needing work", (() => {
  const open = FEEDBACK_STATUSES.filter((s) => isOpenStatus(s));
  return open.join(",") === "new,in_progress,unresolved" && !isOpenStatus("done") && !isOpenStatus("not_required");
})(), FEEDBACK_STATUSES.filter((s) => isOpenStatus(s)).join(","));
check("four kinds of report, all labelled", (() => {
  const ids = FEEDBACK_KINDS.map((k) => k.id);
  return ids.join(",") === "improvement,bug,content,other" && FEEDBACK_KINDS.every((k) => k.label && k.hint);
})(), FEEDBACK_KINDS.map((k) => k.id).join(","));
check("a kind without a label falls back instead of showing undefined", kindLabel("nonsense" as never) === "Feedback");

const feedbackAt = (id: string, status: FeedbackStatus, created_at: string): FeedbackEntry => ({
  id,
  user_id: null,
  email: null,
  name: null,
  kind: "bug",
  message: "The print button does nothing on iOS.",
  page: "/paper/x",
  status,
  admin_note: null,
  created_at,
  updated_at: created_at,
});

const inbox = [
  feedbackAt("f1", "new", "2026-12-01T10:00:00.000Z"),
  feedbackAt("f2", "done", "2026-12-05T10:00:00.000Z"),
  feedbackAt("f3", "in_progress", "2026-12-03T10:00:00.000Z"),
  feedbackAt("f4", "not_required", "2026-12-02T10:00:00.000Z"),
  feedbackAt("f5", "unresolved", "2026-12-06T10:00:00.000Z"),
];
check("inbox counts add up to the total", (() => {
  const counts = feedbackCounts(inbox);
  const sum = FEEDBACK_STATUSES.reduce((n, s) => n + counts[s], 0);
  return counts.all === 5 && sum === 5 && counts.done === 1 && counts.not_required === 1;
})(), feedbackCounts(inbox));
check("an empty inbox has zero in every state, not NaN", (() => {
  const counts = feedbackCounts([]);
  return counts.all === 0 && FEEDBACK_STATUSES.every((s) => counts[s] === 0);
})());
check("newest report is first", sortFeedback(inbox).map((e) => e.id).join(",") === "f5,f2,f3,f4,f1", sortFeedback(inbox).map((e) => e.id).join(","));
check("sorting does not mutate the list it is given", (() => {
  const input = [...inbox];
  sortFeedback(input);
  return input.map((e) => e.id).join(",") === inbox.map((e) => e.id).join(",");
})());

// --- text quality: the PDF's damage has to be visible, not swallowed ---
const words = new Set(
  readFileSync("lib/data/words.txt", "utf8")
    .split("\n")
    .map((word) => word.trim())
    .filter(Boolean),
);

const cleanStatement =
  "A block of mass 2 kg is placed on a rough horizontal surface. A horizontal force of 10 N is applied on the block. If the coefficient of friction between the block and the surface is 0.2, the acceleration of the block is : (Take g = 10 m/s²)";
check("a clean statement passes", textIssues(cleanStatement, words).length === 0, issueSummary(textIssues(cleanStatement, words)));
check(
  "a numerical blank (___ cm) is not broken symbols",
  textIssues(
    "In a system, two particles of masses m1 = 3 kg and m2 = 2 kg are placed at a certain distance. The particle of mass m1 is moved towards the centre of mass through 2 cm. The particle of mass m2 should move by the distance ___ cm.",
    words,
  ).length === 0,
  issueSummary(textIssues("The distance is ___ cm.", words)),
);
check(
  "the exam banner is caught",
  textIssues(
    "JEEMain 2024 (Online) 4th April Evening Shift In a system two particles of masses m1 = 3kg and m2 = 2kg are placed at certain distance from each other.",
    words,
  ).some((i) => i.code === "exam_header"),
);
check(
  "a missing space before the sentence is caught",
  textIssues("wrap Two blocks of masses 2 kg and 1 kg respectively, are tied to the ends of a string.", words).some(
    (i) => i.code === "junk_prefix",
  ),
);
check(
  "watermark dust inside a sentence is caught",
  textIssues(
    "Two blocks are tied to a string which passes over ae i a light frictionless pulley as shown in the figure below.",
    words,
  ).some((i) => i.code === "unknown_words"),
);
check(
  "repeated letters are caught",
  textIssues("The two pieces fly off with a speed of eee 18 m/s each and then collide.", words).some(
    (i) => i.code === "noise_letters",
  ),
);
check(
  "underscores welded to a word are caught",
  textIssues("The distance is distance__-s cm from the centre of mass of the system here.", words).some(
    (i) => i.code === "broken_math",
  ),
);
check(
  "roman numerals in a match-the-list question are not noise",
  textIssues(
    "Match List - I with List - II : List - II (Use) : (i) Anode (ii) Cathode (iii) Converts energy (iv) Does not involve any ion.",
    words,
  ).length === 0,
  issueSummary(textIssues("Match List - I with List - II : (i) Anode (ii) Cathode (iii) Converts (iv) Does not.", words)),
);
check(
  "a comma list of values is not broken punctuation",
  textIssues("The values are : Al, -1.66, Sc, -2.08, Fe, +0.77, Hg, +0.79 and the arrangement is asked.", words).length === 0,
  issueSummary(textIssues("The values are : Al, -1.66, Sc, -2.08, Fe, +0.77.", words)),
);
check(
  "technical vocabulary longer than five letters is not judged",
  textIssues("How long should water be electrolysed so that the oxygen released can burn 27.66 g of diborane?", words).length === 0,
  issueSummary(textIssues("How long should water be electrolysed so that the oxygen can burn diborane?", words)),
);
check("vs is a list marker, not a misprint", textIssues("Choose the representation of titration of benzoic acid vs sodium hydroxide.", words).length === 0);

check("a name is not OCR dust", textIssues("According to Newton, a body of mass 2 kg stays at rest unless a force acts.", words).length === 0);
check("isReadable mirrors the issues", isReadable(cleanStatement, words) === true && isReadable("eee 2 3", words) === false);
check(
  "an empty statement is refused",
  textIssues("   ", words).length > 0 && textIssues("", words).length > 0,
);
check(
  "stripping the banner leaves the sentence",
  stripExamHeader("JEEMain 2024 (Online) 4th April Evening Shift A ball is dropped from a height of 20 m.").startsWith("A ball is dropped"),
  stripExamHeader("JEEMain 2024 (Online) 4th April Evening Shift A ball is dropped from a height of 20 m."),
);
check(
  "every issue code has a human label",
  (["exam_header", "shift_header", "junk_prefix", "unknown_words", "noise_letters", "broken_math", "punctuation"] as const).every(
    (code) => issueLabel(code).length > 5 && issueLabel(code) !== code,
  ),
);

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

// ---------------------------------------------------------------------------
// The formatting gate students actually feel.
//
// `latexProblem` only recognises shapes; a solution could pass it and still
// reach the page as a red KaTeX error box. These cases are exactly that kind of
// text: no pattern says "wrong", but KaTeX refuses it.
// ---------------------------------------------------------------------------
const structurallyFineButBroken = "Using $\\left( a + b$ we get the value.";
check(
  "a formula KaTeX refuses is caught even though no pattern matches",
  latexProblem(structurallyFineButBroken) === null && katexProblem(structurallyFineButBroken) !== null,
  String(katexProblem(structurallyFineButBroken)),
);
check(
  "a well-formed solution passes the KaTeX gate",
  katexProblem("Using $v = u + at$ we get $v = 12\\,\\mathrm{m/s}$, so the answer is 12.") === null,
  String(katexProblem("Using $v = u + at$ we get $v = 12\\,\\mathrm{m/s}$, so the answer is 12.")),
);
check(
  "an unsupported environment fails the combined check",
  solutionMarkupProblem("$$\\begin{align} a &= b \\\\ c &= d \\end{align}$$ and more text here.") !== null,
  String(solutionMarkupProblem("$$\\begin{align} a &= b \\\\ c &= d \\end{align}$$ and more text here.")),
);
check(
  "repairing the markup is cheaper than repairing the model",
  solutionMarkupProblem(cleanSolutionText("**Step 1** \\(x = 3\\)\n\\begin{align} a &= b \\\\ c &= d \\end{align}")) === null,
  String(solutionMarkupProblem(cleanSolutionText("**Step 1** \\(x = 3\\)\n\\begin{align} a &= b \\\\ c &= d \\end{align}"))),
);
check(
  "cleaning keeps every digit",
  (cleanSolutionText("\\begin{align} 2x &= 14 \\end{align}").match(/\d/g) ?? []).join("") === "214",
);
check(
  "cleaning never strips a minus sign from a formula",
  cleanSolutionText("$$\n- x = 3\n$$").includes("- x = 3"),
);

// Realistic solutions must pass the same gate the pipeline enforces, or the
// queue would reject everything and the bank would stay empty.
const realSolutions: { name: string; text: string }[] = [
  {
    name: "physics: fractions, units and display maths",
    text: "Using $v^2 = u^2 + 2as$ with $u = 0$, $a = 2\\,\\mathrm{m/s^2}$ and $s = 25\\,\\mathrm{m}$:\n\n$$v = \\sqrt{2 \\times 2 \\times 25} = 10\\,\\mathrm{m/s}$$\n\nTherefore the speed is $10\\,\\mathrm{m/s}$.",
  },
  {
    name: "chemistry: equilibrium arrows and subscripts",
    text: "For $\\mathrm{N_2} + 3\\mathrm{H_2} \\rightleftharpoons 2\\mathrm{NH_3}$ the forward reaction is exothermic, so $K_p$ falls as $T$ rises. Therefore the yield decreases.",
  },
  {
    name: "maths: aligned block with two unknowns",
    text: "$$\\begin{aligned} x + y &= 5 \\\\ 2x - y &= 4 \\end{aligned}$$ Adding the two equations gives $3x = 9$, so $x = 3$ and $y = 2$.",
  },
  {
    name: "numerical: energy with a fraction bar",
    text: "The kinetic energy is $E = \\frac{1}{2}mv^2 = \\frac{1}{2} \\times 4 \\times 3^2 = 18\\,\\mathrm{J}$. Therefore the energy is 18.",
  },
];

for (const item of realSolutions) {
  const problem = solutionMarkupProblem(item.text);
  check(`real solution passes the gate: ${item.name}`, problem === null, String(problem));
}

check(
  "a genuinely broken formula still fails the gate",
  solutionMarkupProblem("$$\\frac{1}{2 \\times 3$$ and then the rest of the text.") !== null,
);

check("clean solution passes the render check", latexProblem(goodSolution) === null, latexProblem(goodSolution));
check("markdown image is refused", latexProblem(goodSolution + "\n![figure](http://x/y.png)") === "markdown image");
check(
  "embedded image is refused",
  latexProblem(goodSolution + "\n\\includegraphics[width=4cm]{fig1}") === "embedded image",
);
check("html tag is refused", latexProblem(goodSolution + "\n<img src=\"x.png\">") === "HTML or image tag");
check("unbalanced dollars are refused", latexProblem("Let $x = 2 and stop there. Then $y$ is fine.") !== null);
check("markdown bold is refused", latexProblem("This is **wrong** and long enough to pass.") === "markdown bold");

// --- maths that arrived without its dollars ---------------------------------
// An OpenRouter answer (CHE-THM-108) opened with "so \Delta U_{YX}=-\Delta
// U_{XY}" and no delimiters. The renderer printed the backslashes literally and
// the underscore of the subscript as punctuation, which is what the owner saw.
const bareFirstLaw = "Internal energy is a state function, so \\Delta U_{YX}=-\\Delta U_{XY}; the first law is \\Delta U=q+w where w is work done on the gas.";
check(
  "bare LaTeX in a sentence gets dollars around it",
  wrapStrayMath(bareFirstLaw).includes("$\\Delta U_{YX}=-\\Delta U_{XY}$"),
  wrapStrayMath(bareFirstLaw),
);
check(
  "every bare formula in the sentence is caught, not just the first",
  wrapStrayMath(bareFirstLaw).includes("$\\Delta U=q+w$"),
  wrapStrayMath(bareFirstLaw),
);
check(
  "no backslash command survives outside maths after wrapping",
  splitMath(normalizeMarkup(bareFirstLaw)).every(
    (segment) => segment.type === "math" || !/\\[A-Za-z]|[_^]\{/.test(segment.value),
  ),
  normalizeMarkup(bareFirstLaw),
);
check(
  "prose without maths is untouched",
  wrapStrayMath("The gas does work on the surroundings and cools down.") ===
    "The gas does work on the surroundings and cools down.",
);
check(
  "a formula already inside dollars is not wrapped twice",
  wrapStrayMath("Energy $\\Delta U = -8$ J here.") === "Energy $\\Delta U = -8$ J here.",
  wrapStrayMath("Energy $\\Delta U = -8$ J here."),
);
check(
  "an equation written flat in prose is wrapped",
  wrapStrayMath("For the return leg U=q+w applies.").includes("$U=q+w$"),
  wrapStrayMath("For the return leg U=q+w applies."),
);
check(
  "wrapping never loses a digit",
  (wrapStrayMath(bareFirstLaw).match(/[0-9]/g) ?? []).join("") ===
    (bareFirstLaw.match(/[0-9]/g) ?? []).join(""),
);
// The variable follows its command: CHE-THM-047 (Groq) wrote "the internal
// energy change \Delta U, which … change \Delta H by …" and wrapping only the
// command left a stray "U" outside the maths.
const deltaRun =
  "Concept: Bomb calorimetry gives the internal energy change \\Delta U, which is related to the enthalpy change \\Delta H by \\Delta H = \\Delta U + \\Delta n_{\\text{gas}}RT.";
check(
  "the variable after a command stays inside the formula",
  wrapStrayMath(deltaRun).includes("$\\Delta U$"),
  wrapStrayMath(deltaRun),
);
check(
  "no bare U survives that sentence",
  !/\$\\Delta\$ U/.test(wrapStrayMath(deltaRun)),
  wrapStrayMath(deltaRun),
);

// Some providers escape the JSON twice, so the database holds `\\Delta` — a line
// break followed by the word "Delta" (CHE-THM-056, Groq).
check(
  "a doubly escaped command is collapsed",
  collapseOverEscaped("$$\\\\Delta G = \\\\Delta H$$") === "$$\\Delta G = \\Delta H$$",
  collapseOverEscaped("$$\\\\Delta G = \\\\Delta H$$"),
);
check(
  "a real row break inside an alignment block is kept",
  collapseOverEscaped("$$\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}$$") ===
    "$$\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}$$",
  collapseOverEscaped("$$\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}$$"),
);
check(
  "collapsing never changes a digit",
  (collapseOverEscaped("$$\\\\frac{1}{2} = 0.5$$").match(/[0-9]/g) ?? []).join("") === "1205",
);
check(
  "an over-escaped solution renders after display normalisation",
  katexProblem(normalizeMarkup("Concept: Gibbs free energy. $$\\\\Delta G = \\\\Delta H - T\\\\Delta S$$")) === null,
  String(katexProblem(normalizeMarkup("Concept: Gibbs free energy. $$\\\\Delta G = \\\\Delta H - T\\\\Delta S$$"))),
);

check(
  "the stored text of that solution is cleaned before it is saved",
  splitMath(cleanSolutionText(bareFirstLaw)).every(
    (segment) => segment.type === "math" || !/\\[A-Za-z]|[_^]\{/.test(segment.value),
  ),
  cleanSolutionText(bareFirstLaw),
);

check(
  "JSON-stripped tab escapes in \\text, \\times, \\theta, \\to are recovered",
  recoverJsonControlEscapes("$W = 1.5 \times 10^{-2} \text{ N}$, $\theta = 30^\\circ$, $x \to 0$") ===
    "$W = 1.5 \\times 10^{-2} \\text{ N}$, $\\theta = 30^\\circ$, $x \\to 0$",
  recoverJsonControlEscapes("$W = 1.5 \times 10^{-2} \text{ N}$, $\theta = 30^\\circ$, $x \to 0$"),
);
check(
  "JSON-stripped \\f, \\b, \\r, and math \\n escapes are recovered and triple $$$ normalised",
  recoverJsonControlEscapes("$$E = \frac{1}{2} mv^2$$$ with $\beta = 2$, $a \neq 0$, $\rightarrow 4$") ===
    "$$E = \\frac{1}{2} mv^2$$ with $\\beta = 2$, $a \\neq 0$, $\\rightarrow 4$",
  recoverJsonControlEscapes("$$E = \frac{1}{2} mv^2$$$ with $\beta = 2$, $a \neq 0$, $\rightarrow 4$"),
);
check(
  "adjacent display blocks $$$$ stay separate",
  recoverJsonControlEscapes("$$x = 1$$$$y = 2$$") === "$$x = 1$$$$y = 2$$",
);
check(
  "cleanSolutionText recovers \\text from tab before saving and passes KaTeX",
  (() => {
    const cleaned = cleanSolutionText("Using $W = 1.5 \times 10^{-2} \text{ N}$, $$R = \frac{V}{I}$$$ Therefore, $R = 5 \text{ }\\Omega$.");
    return !cleaned.includes("\t") && cleaned.includes("\\text{ N}") && !cleaned.includes("$$$") && solutionMarkupProblem(cleaned) === null;
  })(),
);
check(
  "normalizeMarkup recovers tab-corrupted \\text on already-stored questions and solutions",
  normalizeMarkup("Volume is $40\text{ mL}$ and $\frac{1}{2}$.").includes("\\text{ mL}") &&
    normalizeMarkup("Volume is $40\text{ mL}$ and $\frac{1}{2}$.").includes("\\frac{1}{2}"),
);
check(
  "garble check catches C1 control chars, foreign scripts, corrupted \\tau\\tau, \\times\\times, and bare ext{",
  solutionGarbleProblem("Charge $10\\text{ }\u0090\\text{ C}$.") !== null &&
    solutionGarbleProblem("Thus,\u10d4\u10d1\u10d4\u10da\u10d8 the circuit simplifies.") !== null &&
    solutionGarbleProblem("Force $F = \\frac{1}{4\\tau\\tau_0}$.") !== null &&
    solutionGarbleProblem("$L = s \\times \\times 3$.") !== null &&
    solutionGarbleProblem("$V = 10 ext{ V}$.") !== null &&
    solutionGarbleProblem("Using $V = 10\\,\\mathrm{V}$, therefore $I = 2\\,\\mathrm{A}$.") === null,
);
check(
  "Gemini prefers Flash and Gemma 4 31B/26B ahead of Flash Lite",
  (() => {
    const gemini = providerConfigs({ GEMINI_API_KEY: "test", NODE_ENV: "test" }).find((p) => p.id === "gemini");
    if (!gemini) return false;
    const liteIdx = gemini.models.indexOf("gemini-3.5-flash-lite");
    const lite31Idx = gemini.models.indexOf("gemini-3.1-flash-lite");
    return (
      liteIdx > 0 &&
      lite31Idx > liteIdx &&
      gemini.models.indexOf("gemini-3.8-flash") < liteIdx &&
      gemini.models.indexOf("gemma-4-31b-it") < liteIdx &&
      gemini.models.indexOf("gemma-4-26b-a4b-it") < liteIdx
    );
  })(),
);
check(
  "solutionStyleProblem rejects prose-heavy / display-less drafts while allowing clean equation-first and qualitative drafts",
  (() => {
    const mathMcq = { subject: "Mathematics", type: "MCQ" as const };
    const chemMcq = { subject: "Chemistry", type: "MCQ" as const };
    const phyNum = { subject: "Physics", type: "NUMERICAL" as const };
    const cramProse =
      "Substituting $\\mu=-5$ into $\\frac{3\\lambda-2}{2\\mu+3} = \\frac{2\\lambda}{\\mu+2}$ gives $\\frac{3\\lambda-2}{-7} = \\frac{2\\lambda}{-3} \\Rightarrow -9\\lambda+6 = -14\\lambda \\Rightarrow 5\\lambda = -6 \\Rightarrow \\lambda = -1.2$.\nTherefore, option (A) is correct.";
    const mathNoDisplay =
      "Equating coordinates gives $7+t = 1+3s$.\nSolving for $s$ gives $s=2$.\nTherefore, option (B) is correct.";
    const goodMath =
      "Core concept: Intersection of two lines.\n$$7+t = 1+3s$$\n$$5 = -3+4s \\Rightarrow s = 2$$\n$$t = 3(2) - 6 = 0$$\nTherefore, option (B) is correct.";
    const goodQualitativeChem =
      "Core concept: $\\mathrm{SN1}$ reactions proceed via a planar carbocation.\nNucleophilic attack occurs equally from both faces, giving a racemic mixture.\nTherefore, option (C) is correct.";
    const goodMultiLineDisplay =
      "Core concept: System of linear equations.\n$$\n\\begin{aligned}\nx + y &= 5 \\\\\nx - y &= 1\n\\end{aligned}\n$$\nTherefore, the value of $x$ is $3$.";
    const tooManyDisplayBlocks = Array.from({ length: 14 }, (_, i) => `$$x_${i} = ${i}$$`).join("\n");
    const tooLongDraft = `Core concept:\n$$x = 1$$\n${"Step detail: simplify the expression cleanly.\n".repeat(32)}Therefore, option (A) is correct.`;
    return (
      solutionStyleProblem(cramProse, mathMcq) !== null &&
      solutionStyleProblem(mathNoDisplay, mathMcq) !== null &&
      solutionStyleProblem(mathNoDisplay, phyNum) !== null &&
      solutionStyleProblem(tooManyDisplayBlocks, mathMcq) !== null &&
      solutionStyleProblem(tooLongDraft, mathMcq) !== null &&
      solutionStyleProblem(tooLongDraft, mathMcq, { allowVerbose: true }) === null &&
      solutionStyleProblem(goodMath, mathMcq) === null &&
      solutionStyleProblem(goodQualitativeChem, chemMcq) === null &&
      solutionStyleProblem(goodMultiLineDisplay, phyNum) === null &&
      !needsStoredCondense(mathNoDisplay, false)
    );
  })(),
);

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



check(
  "units written in mixed case are not noise",
  textIssues("The volume (in mL) of 0.1 N NaOH required to neutralise 10 mL of phosphinic acid is ____.", words).length === 0,
  issueSummary(textIssues("The volume (in mL) of 0.1 N NaOH required to neutralise 10 mL of phosphinic acid.", words)),
);
check(
  "a question that opens with its blank is not a junk prefix",
  textIssues("____ grams of 3-Hydroxy propanal must be dehydrated to produce 7.8 g of acrolein.", words).length === 0,
  issueSummary(textIssues("____ grams of 3-Hydroxy propanal must be dehydrated.", words)),
);
check(
  "a quoted variable is a variable, not a vowel-less fragment",
  textIssues("$6.023 \\times 10^{22}$ molecules are present in 10 g of a substance 'x'. The molarity of a solution is asked.", words).length === 0,
  issueSummary(textIssues("10 g of a substance 'x'. The molarity of a solution is asked.", words)),
);
check(
  "a possessive is a word with a tail, not a new word",
  textIssues("The van't Hoff factor of the solution is 2.67 at this concentration and the temperature is asked.", words).length === 0,
  issueSummary(textIssues("The van't Hoff factor of the solution is asked here.", words)),
);
check("esu is a unit", textIssues("A potential difference V esu is applied between two charged plates and the field is asked.", words).length === 0);

check(
  "hyphenated compounds are not judged",
  textIssues("If m and n are co-prime, then m + n is equal to the value asked in this question.", words).length === 0 &&
    textIssues("A modern grand-prix racing car travels on a flat circular track of radius R with speed v.", words).length === 0,
  issueSummary(textIssues("If m and n are co-prime then the value is asked here.", words)),
);

// --- the signature that makes a paper reloadable --------------------------
// A paper can only be re-read with the signature the server issued with it, so
// the signature has to be bound to the exact set and to our secret.
const SECRET = "test-secret";
const paperIds = ["PHY-COM-118", "MAT-CAL-4", "CHE-EQU-77"];
const paperSig = signQuestionIds(paperIds, SECRET);
check("a paper's signature verifies over its own ids", questionIdsSignatureValid(paperIds, paperSig, SECRET));
check("the order the ids arrive in does not matter", questionIdsSignatureValid([...paperIds].reverse(), paperSig, SECRET));
check("a different secret does not verify", !questionIdsSignatureValid(paperIds, paperSig, "other-secret"));
check(
  "swapping one id in breaks the signature",
  !questionIdsSignatureValid(["PHY-COM-119", ...paperIds.slice(1)], paperSig, SECRET),
);
check(
  "adding an id to the set breaks the signature",
  !questionIdsSignatureValid([...paperIds, "MAT-CAL-5"], paperSig, SECRET),
);
check("an empty signature is refused", !questionIdsSignatureValid(paperIds, "", SECRET));
check(
  "a signature made with another prefix is not interchangeable",
  !questionIdsSignatureValid(paperIds, signQuestionIds([], SECRET), SECRET),
);

// --- the limiter that stops a loop from draining the bank -----------------
check("a burst is allowed up to the limit", allowRequest("unit-test-key", 2, 60_000) && allowRequest("unit-test-key", 2, 60_000));
check("the request after the limit is refused", !allowRequest("unit-test-key", 2, 60_000));
check("another caller is unaffected", allowRequest("another-key", 2, 60_000));

// Thirty students behind one college address must not share one allowance.
{
  const shared = new Request("https://fuxjee.vercel.app/api/questions/select", {
    headers: { "x-forwarded-for": "203.0.113.9" },
  });
  const a = limitKey(shared, "user-a");
  const b = limitKey(shared, "user-b");
  check("one IP, two signed-in readers, two buckets", a !== b && a === "user:user-a", `${a} / ${b}`);
  check("a guest falls back to the address", limitKey(shared, null) === "ip:203.0.113.9", limitKey(shared, null));
}


// --- the real paper of a date ---------------------------------------------
// `exam_date` is not a date: the bank holds `2025-04-08`, `8 Apr`, `02 Apr 2025`
// and `8th April 2025` for the same morning. Nothing may be dated by string
// comparison, and nothing older than 2025 may ever be pulled in.
{
  const same: Array<[string, number | null, string | null]> = [
    ["2025-04-08", 2025, "2025-04-08"],
    ["8 Apr 2025", 2025, "2025-04-08"],
    ["08 Apr 2025", 2025, "2025-04-08"],
    ["8th April 2025", 2025, "2025-04-08"],
    ["8 Apr", 2025, "2025-04-08"],
    ["22nd January 2026", 2026, "2026-01-22"],
    ["22 Jan", 2026, "2026-01-22"],
    ["2 Apr", 2025, "2025-04-02"],
  ];
  for (const [raw, year, expected] of same) {
    check(`"${raw}" parses to ${expected}`, parseExamDate(raw, year) === expected, parseExamDate(raw, year));
  }
  check("no date is not a date", parseExamDate("", 2025) === null);
  check("prose is not a date", parseExamDate("Session 1", 2025) === null);
  check("31 February is refused", parseExamDate("31 Feb 2025", 2025) === null);
  check("a year-less date needs a year to settle it", parseExamDate("8 Apr", null) === null);

  check("Morning", normaliseShift("Morning") === "Morning");
  check("Morning Shift", normaliseShift("Morning Shift") === "Morning");
  check("Shift 1", normaliseShift("Shift 1") === "Morning");
  check("Evening", normaliseShift("Evening") === "Evening");
  check("Evening Shift", normaliseShift("Evening Shift") === "Evening");
  check("Shift 2", normaliseShift("Shift 2") === "Evening");
  check("an empty shift is not a guess", normaliseShift("") === null);
}

function paperRow(
  id: string,
  year: number,
  session: string,
  exam_date: string,
  shift: string,
  subject: string,
  type: "MCQ" | "NUMERICAL",
): PaperRow {
  return { id, year, session, exam_date, shift, subject, type };
}

/** A real paper: 20 MCQ + 5 numerical in each subject. */
function realPaper(
  prefix: string,
  year: number,
  session: string,
  exam_date: string,
  shift: string,
): PaperRow[] {
  const rows: PaperRow[] = [];
  for (const subject of subjects) {
    for (let i = 0; i < 20; i += 1) rows.push(paperRow(`${prefix}-${subject}-M${i}`, year, session, exam_date, shift, subject, "MCQ"));
    for (let i = 0; i < 5; i += 1) rows.push(paperRow(`${prefix}-${subject}-N${i}`, year, session, exam_date, shift, subject, "NUMERICAL"));
  }
  return rows;
}

{
  // Eight spellings, one paper.
  const spellings = ["2025-04-08", "8 Apr 2025", "08 Apr 2025", "8th April 2025", "8 Apr"];
  const rows: PaperRow[] = spellings.flatMap((date, index) => [
    paperRow(`s${index}-p`, 2025, "Session 2", date, index % 2 ? "Morning Shift" : "Morning", "Physics", "MCQ"),
    paperRow(`s${index}-c`, 2025, "Session 2", date, index % 2 ? "Shift 1" : "Shift 1", "Chemistry", "MCQ"),
  ]);
  const catalogue = summarisePapers(rows);
  check("one date written five ways is one paper", catalogue.papers.length === 1, catalogue.papers.length);
  check("both shifts keep their own paper", summarisePapers([...rows, ...rows.map((r, i) => ({ ...r, id: `${r.id}-e`, shift: "Evening" }))]).papers.length === 2);
  check("the paper's label is readable", catalogue.papers[0]?.label === "8 Apr 2025 · Morning", catalogue.papers[0]?.label);
  check("a half-held paper is not complete", catalogue.papers[0]?.complete === false);
  check("a 10-question paper is below the 25-question floor", catalogue.papers[0]?.available === false);
  check("missing counts the gap to 75", catalogue.papers[0]?.missing === 65, catalogue.papers[0]?.missing);
  check("2024 rows never become a paper", summarisePapers([paperRow("old", 2024, "Session 1", "24 Jan 2024", "Morning", "Physics", "MCQ")]).papers.length === 0);
  check("a 2025 row without a readable date is skipped as undated", summarisePapers([paperRow("x", 2025, "Session 1", "some day", "Morning", "Physics", "MCQ")]).undated === 1);
  check("parseExamDate resolves year-less string using row year", parseExamDate("22 Jan", 2026) === "2026-01-22");
  check("normaliseShift maps Shift 2 to Evening", normaliseShift("Shift 2") === "Evening");
}

{
  // A paper the bank holds whole comes back as a full 75-question replica.
  const rows = realPaper("whole", 2025, "Session 2", "8 Apr 2025", "Evening Shift");
  const catalogue = summarisePapers(rows);
  check("a whole paper is complete", catalogue.papers[0]?.complete === true);
  check("a whole paper is available", catalogue.papers[0]?.available === true);
  const built = buildPaperMock(rows, catalogue.papers[0].key);
  check("the full replica is 75 questions", built.total === 75, built.total);
  check("the full replica is marked complete", built.complete === true);
  check("the full replica gets 3 hours", built.durationSec === 10800, built.durationSec);
  check("the full replica says so", built.note.startsWith("Full replica"), built.note);
  check("no question is used twice", new Set(built.ids).size === built.ids.length);
  const perSubject = subjects.map((subject) => built.ids.filter((id) => id.startsWith(`whole-${subject}-`)).length);
  check("the full replica keeps 25 per subject", perSubject.every((n) => n === 25), perSubject);
  check(
    "every subject keeps 20 MCQ then 5 numerical",
    subjects.every(
      (subject) =>
        built.ids.filter((id) => id.startsWith(`whole-${subject}-M`)).length === 20 &&
        built.ids.filter((id) => id.startsWith(`whole-${subject}-N`)).length === 5,
    ),
  );
}

{
  // A paper with >= 25 questions returns ONLY its own questions — never mixed with other dates.
  const partialTarget = [
    ...Array.from({ length: 15 }, (_, i) => paperRow(`part-Physics-M${i}`, 2025, "Session 2", "8 Apr 2025", "Morning", "Physics", "MCQ")),
    ...Array.from({ length: 15 }, (_, i) => paperRow(`part-Chemistry-M${i}`, 2025, "Session 2", "8th April 2025", "Morning Shift", "Chemistry", "MCQ")),
    ...Array.from({ length: 10 }, (_, i) => paperRow(`part-Mathematics-M${i}`, 2025, "Session 2", "08 Apr 2025", "Shift 1", "Mathematics", "MCQ")),
  ];
  const near = realPaper("near", 2025, "Session 2", "7 Apr 2025", "Morning");
  const otherYear = realPaper("y26", 2026, "Session 2", "6 Apr 2026", "Morning");
  const older = realPaper("y24", 2024, "Session 2", "8 Apr 2024", "Morning");

  const rows = [...partialTarget, ...near, ...otherYear, ...older];
  const catalogue = summarisePapers(rows);
  const targetKey = catalogue.papers.find((paper) => paper.date === "2025-04-08" && paper.shift === "Morning" && paper.year === 2025)?.key;
  check("the 40-question paper exists in the catalogue", Boolean(targetKey), targetKey);
  const built = buildPaperMock(rows, targetKey as string);
  check("a 40-question paper stays 40 questions (no mixing)", built.total === 40, built.total);
  check("a 40-question paper is not marked complete", built.complete === false);
  check("every question comes strictly from the chosen date", built.ids.every((id) => id.startsWith("part-")));
  check("nothing from nearest date is mixed in", built.ids.every((id) => !id.startsWith("near-")));
  check("nothing from 2024 is used", built.ids.every((id) => !id.startsWith("y24-")));
  check("duration scales at 2 min 24 s per question", built.durationSec === Math.round(40 * SECONDS_PER_QUESTION), built.durationSec);
  check("the note counts the real questions without mixing", built.note.includes("40 of the 75"), built.note);
}

{
  // Ranking by most questions first & minimum 25 threshold.
  const p45 = Array.from({ length: 45 }, (_, i) => paperRow(`p45-${i}`, 2026, "Session 1", "22 Jan 2026", "Morning", subjects[i % 3], "MCQ"));
  const p25 = Array.from({ length: MIN_MOCK_QUESTIONS }, (_, i) => paperRow(`p25-${i}`, 2025, "Session 1", "22 Jan 2025", "Morning", subjects[i % 3], "MCQ"));
  const p24 = Array.from({ length: MIN_MOCK_QUESTIONS - 1 }, (_, i) => paperRow(`p24-${i}`, 2025, "Session 1", "23 Jan 2025", "Evening", subjects[i % 3], "MCQ"));
  const rows = [...p24, ...p25, ...p45];
  const catalogue = summarisePapers(rows);
  const ranked = papersBySize(catalogue.papers);
  check("papersBySize puts fullest date first", ranked.map((p) => p.total).join(",") === "45,25,24", ranked.map((p) => p.total));
  check("fullestPaper picks the 45-question paper", fullestPaper(catalogue.papers)?.total === 45);
  check("a 25-question paper is available", ranked[1]?.available === true);
  check("a 24-question paper is not available", ranked[2]?.available === false);

  let tooSmall = false;
  try {
    buildPaperMock(rows, ranked[2].key);
  } catch (error) {
    tooSmall = error instanceof PaperTooSmallError;
  }
  check("a paper under 25 questions is refused with PaperTooSmallError", tooSmall);
  check("fullestPaper is null when all papers are under 25", fullestPaper(summarisePapers(p24).papers) === null);
}

{
  // Multiple complete 75-question papers are ordered strictly by date & shift (Morning before Evening), before incomplete ones.
  const janMorning = realPaper("jm", 2025, "Session 1", "22 Jan 2025", "Morning");
  const janEvening = [
    ...realPaper("je", 2025, "Session 1", "22 Jan 2025", "Evening"),
    paperRow("je-extra", 2025, "Session 1", "22 Jan 2025", "Evening", "Physics", "MCQ"),
  ];
  const aprMorning = realPaper("am", 2026, "Session 2", "6 Apr 2026", "Morning");
  const partial50 = Array.from({ length: 50 }, (_, i) =>
    paperRow(`p50-${i}`, 2026, "Session 2", "8 Apr 2026", "Evening", subjects[i % 3], "MCQ"),
  );
  const catalogue = summarisePapers([...janEvening, ...partial50, ...janMorning, ...aprMorning]);
  const ranked = papersBySize(catalogue.papers);
  check(
    "complete papers come before incomplete ones even on a newer date, and sort by date then Morning before Evening",
    ranked.map((p) => `${p.date}|${p.shift}`).join(",") ===
      "2026-04-06|Morning,2025-01-22|Morning,2025-01-22|Evening,2026-04-08|Evening",
    ranked.map((p) => `${p.date}|${p.shift}|${p.total}`),
  );
  check("fullestPaper picks the first completed paper by date & shift", fullestPaper(catalogue.papers)?.label === "6 Apr 2026 · Morning");
}

{
  // Recent trends & per-chapter caps: a chapter with 1-2 questions/shift in recent years (even with many old 2005-2015 questions)
  // must never dominate a 25-question Physics section over a chapter with 5-6 questions/shift.
  const trendPool: PoolQuestion[] = [];
  const addChapter = (chapter: string, recentCount: number, oldCount: number) => {
    for (let i = 0; i < recentCount; i++) {
      trendPool.push({
        id: `tr-${chapter}-r-${i}`,
        subject: "Physics",
        chapter,
        type: i % 5 === 0 ? "NUMERICAL" : "MCQ",
        difficulty: difficulties[i % 3],
        year: 2024 + (i % 3),
        session: i % 2 === 0 ? "Session 1" : "Session 2",
        concept_cluster: `c-${i % 4}`,
      });
    }
    for (let i = 0; i < oldCount; i++) {
      trendPool.push({
        id: `tr-${chapter}-o-${i}`,
        subject: "Physics",
        chapter,
        type: i % 5 === 0 ? "NUMERICAL" : "MCQ",
        difficulty: difficulties[i % 3],
        year: 2005 + (i % 10),
        session: i % 2 === 0 ? "Session 1" : "Session 2",
        concept_cluster: `c-${i % 4}`,
      });
    }
  };
  // High recent trend: 110 recent (5-6x Motion in a Straight Line), 10 old
  addChapter("Units & Measurements", 110, 10);
  // Low recent trend but bloated with old questions: 20 recent, 160 old
  addChapter("Motion in a Straight Line", 20, 160);
  // 18 other Physics chapters averaging ~20 recent each
  for (let c = 0; c < 18; c++) addChapter(`Other-${c}`, 20, 40);

  let maxMotionInMock = 0;
  let unitsSumMock = 0;
  let motionSumMock = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const m = buildMockSelection(trendPool, ["Physics"], { allowPartial: false, seed });
    const units = m.questions.filter((q) => q.chapter === "Units & Measurements").length;
    const motion = m.questions.filter((q) => q.chapter === "Motion in a Straight Line").length;
    maxMotionInMock = Math.max(maxMotionInMock, motion);
    unitsSumMock += units;
    motionSumMock += motion;
  }
  check("Sunday mock never puts 4-5 Motion in a Straight Line questions in a full-syllabus paper", maxMotionInMock <= 2, maxMotionInMock);
  check("Sunday mock gives high-trend Units & Measurements clearly more questions than Motion", unitsSumMock >= motionSumMock * 3, {
    unitsAvg: unitsSumMock / 20,
    motionAvg: motionSumMock / 20,
  });

  let maxMotionInPaper = 0;
  let unitsSumPaper = 0;
  let motionSumPaper = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const p = generatePaper({ pool: trendPool, subjects: ["Physics"], count: 25, mode: "practice", seed });
    const units = p.questions.filter((q) => q.chapter === "Units & Measurements").length;
    const motion = p.questions.filter((q) => q.chapter === "Motion in a Straight Line").length;
    maxMotionInPaper = Math.max(maxMotionInPaper, motion);
    unitsSumPaper += units;
    motionSumPaper += motion;
  }
  check("Paper generator never puts 4-5 Motion in a Straight Line questions in a full-syllabus paper", maxMotionInPaper <= 2, maxMotionInPaper);
  check("Paper generator gives high-trend Units & Measurements clearly more questions than Motion", unitsSumPaper >= motionSumPaper * 3, {
    unitsAvg: unitsSumPaper / 20,
    motionAvg: motionSumPaper / 20,
  });

  // Single-chapter selection must still deliver all 25 questions without cap interference.
  const onlyMotion = trendPool.filter((q) => q.chapter === "Motion in a Straight Line");
  const singleChapterPaper = generatePaper({ pool: onlyMotion, subjects: ["Physics"], count: 25, mode: "practice", seed: 9 });
  check("Single-chapter 25-question paper still delivers all 25", singleChapterPaper.delivered === 25, singleChapterPaper.delivered);

  // Stored Gemini solution condensing & key-forcing detection helpers
  const singleParagraph = "We apply Ohm's law $V = IR$ for $I = 2\\,\\mathrm{A}$ and $R = 5\\,\\Omega$. Therefore, $V = 10\\,\\mathrm{V}$.";
  const multiLineShort = "Use Ohm's law:\n$$V = IR = 2 \\times 5 = 10\\,\\mathrm{V}$$\nTherefore, the answer is 10.";
  const multiLineComplex = Array.from({ length: 12 }, (_, i) => `Step ${i + 1}: compute intermediate expression $x_${i} = ${i * 2} + y$.`).join("\n");
  const keyForced =
    "Solving gives $0.5$.\nWait, the official answer key says 2, so using correct values gives 2.\nTherefore, the answer is 2.";
  check("single-paragraph stored solution needs cleanup", needsStoredCondense(singleParagraph));
  check("short multi-line stored solution does not need cleanup", !needsStoredCondense(multiLineShort));
  check("genuinely multi-step <=950 char multi-line solution is kept untouched", multiLineComplex.length > 500 && !needsStoredCondense(multiLineComplex));
  check(
    "bloated solution with >10 separate display blocks triggers condensing",
    needsCondense(Array.from({ length: 12 }, (_, i) => `$$x_${i} = ${i}$$`).join("\n")) &&
      needsStoredCondense(Array.from({ length: 12 }, (_, i) => `$$x_${i} = ${i}$$`).join("\n")),
  );
  check(
    "overly long >950 char solution triggers condensing",
    needsCondense("Step detail.\n".repeat(90)) && needsStoredCondense("Step detail.\n".repeat(90)),
  );
  check("key-forced solution is flagged as tainted and queued for re-solve", hasKeyForcing(keyForced) && isTaintedSolution(keyForced) && needsStoredCondense(keyForced));
  check("splitting a single-paragraph solution into short lines counts as an improvement", isCondensedImprovement(singleParagraph, multiLineShort));
  check("refusing scratchpad or key-forced leakage inside condensed output", !isCondensedImprovement(singleParagraph, keyForced));

  // Vision routing & option reverse-engineering guard
  check("Gemini models support diagram images", supportsVision("gemini", "gemini-3.5-flash-lite"));
  check("Groq GPT-OSS is text-only and skipped on diagram questions", !supportsVision("groq", "openai/gpt-oss-120b"));
  check("OpenRouter VL model supports diagram images", supportsVision("openrouter", "nvidia/nemotron-3.5-super-vl:free"));
  check("OpenRouter text-only model is skipped on diagram questions", !supportsVision("openrouter", "meta/muse-ember-1.1:free"));
  const optionReverseEngineered =
    "Using the vertical drop $h$ corresponding to the given options.\nSubstituting the effective height for option (D), $h \\approx 24.01\\,\\mathrm{m}$.";
  check(
    "reverse-engineering a parameter from options is caught as key forcing",
    hasKeyForcing(optionReverseEngineered) && isTaintedSolution(optionReverseEngineered),
  );
  check("diagram question with stored solution is flagged for vision re-solve", needsStoredCondense(multiLineShort, true));
  check(
    "Groq TPD error is recognized as daily per-model quota so sibling gpt-oss-20b is still tried",
    isDailyQuota(new Error("429 Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD)")) &&
      !isAccountWideQuota(new Error("429 Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD)")),
  );
  check(
    "OpenRouter free-models-per-day is recognized as account-wide daily quota",
    isAccountWideQuota(new Error("429 Rate limit exceeded: free-models-per-day")),
  );

  // Arena API (`lib/ai/arena.ts` & `lib/ai/config.ts`)
  const arenaWithOthers = providerConfigs({
    ARENA_API_KEY: "ak-test",
    GROQ_API_KEY: "q",
    GEMINI_API_KEY: "g",
  } as unknown as NodeJS.ProcessEnv);
  check(
    "Arena API leads when ARENA_API_KEY is configured and uses https://api.arena.ai/v1",
    arenaWithOthers[0]?.id === "arena" && arenaWithOthers[0]?.baseUrl === "https://api.arena.ai/v1",
    arenaWithOthers.map((p) => `${p.id}@${p.baseUrl}`).join(","),
  );
  for (const excluded of [
    "arena-auto",
    "arena-router",
    "coding-router-preview",
    "deepseek-v4p1-flash-1214",
    "kimi-k3p1-pro",
    "qwen-3-max",
    "glm-5",
    "minimax-m2",
    "doubao-pro-32k",
    "bytedance/seed-1.6",
    "ernie-4.5",
    "yi-lightning",
    "step-2-16k",
    "hunyuan-turbo",
  ]) {
    check(`Arena filter excludes router/Chinese model ${excluded}`, isChineseOrRouterArenaModel(excluded));
  }
  check(
    "Arena filter excludes opaque ID when owned_by is a Chinese vendor",
    isChineseOrRouterArenaModel("custom-model-v1", { owned_by: "deepseek" }),
  );
  for (const allowed of [
    "claude-opus-5-5",
    "claude-fable-5-2",
    "gpt-6.3-astra",
    "gpt-5.2",
    "o3",
    "gemini-4-neon",
    "grok-4",
    "llama-4-maverick",
    "mistral-large-latest",
    "nvidia/nemotron-3.5-super",
  ]) {
    check(`Arena filter keeps non-Chinese model ${allowed}`, !isChineseOrRouterArenaModel(allowed));
  }
  const orderedArena = filterAndOrderArenaModels(
    [
      { id: "arena-auto" },
      { id: "deepseek-v4p1-flash-1214" },
      { id: "kimi-k3p1-pro" },
      { id: "qwen-3-max" },
      { id: "glm-5" },
      { id: "llama-4-maverick" },
      { id: "gemini-4-neon" },
      { id: "gpt-6.3-astra" },
      { id: "claude-opus-5-5" },
      { id: "claude-haiku-4-5" },
    ],
    ["gpt-6.3-astra", "deepseek-v4p1-flash-1214"],
  );
  check(
    "filterAndOrderArenaModels drops Chinese/router models, honors non-Chinese preferred pins first, and ranks remaining models",
    orderedArena.join("|") === "gpt-6.3-astra|claude-opus-5-5|gemini-4-neon|llama-4-maverick|claude-haiku-4-5",
    orderedArena.join("|"),
  );
  check(
    "Arena frontier models support diagram vision while GPT-OSS stays text-only",
    supportsVision("arena", "claude-opus-5-5") &&
      supportsVision("arena", "claude-fable-5-2") &&
      supportsVision("arena", "gpt-6.3-astra") &&
      supportsVision("arena", "gemini-4-neon") &&
      supportsVision("arena", "grok-4") &&
      !supportsVision("arena", "gpt-oss-120b"),
  );
  check(
    "Arena model restriction errors retire only the model while paid_credits_required classifies as auth",
    classifyFailure({ status: 403, message: "organization_model_restricted: Model disabled for workspace" }) === "model" &&
      classifyFailure({ status: 422, message: "model_not_allowed: Not allowed for key" }) === "model" &&
      classifyFailure({ status: 402, message: "paid_credits_required: Add funds" }) === "auth",
  );

  // OpenRouter live `:free` discovery & NVIDIA NIM / Requesty / Pollinations discovery + vision
  __resetArenaModelCache();
  const orderedOr = filterAndOrderOpenRouterFreeModels(
    [
      { id: "openrouter/free" },
      { id: "deepseek/deepseek-v4:free" },
      { id: "qwen/qwen3.8-30b:free" },
      { id: "z-ai/glm-5.3:free" },
      { id: "baidu/ernie-5.5-flash:free" },
      { id: "openai/gpt-5-paid" },
      { id: "nvidia/nemotron-3-ultra-550b-a55b:free" },
      { id: "nvidia/nemotron-3.5-super-vl:free", architecture: { input_modalities: ["text", "image"] } },
      { id: "google/gemma-4-31b-it:free", architecture: { input_modalities: ["text", "image"] } },
      { id: "recursive/flint-v1.1:free", architecture: { input_modalities: ["text", "image"] } },
      { id: "liquid/lfm-3-1.7b:free" },
      { id: "nvidia/nemotron-3.5-content-safety:free" },
    ],
    ["google/gemma-4-31b-it:free"],
  );
  check(
    "filterAndOrderOpenRouterFreeModels keeps only non-Chinese :free chat models and honors preferred pins",
    orderedOr.join("|") ===
      "google/gemma-4-31b-it:free|nvidia/nemotron-3-ultra-550b-a55b:free|nvidia/nemotron-3.5-super-vl:free|recursive/flint-v1.1:free|liquid/lfm-3-1.7b:free",
    orderedOr.join("|"),
  );
  check(
    "Live OpenRouter catalog input_modalities automatically registers custom vision slugs",
    supportsVision("openrouter", "recursive/flint-v1.1:free") &&
      !supportsVision("openrouter", "liquid/lfm-3-1.7b:free"),
  );

  const orderedRequesty = filterAndOrderRequestyFreeModels([
    { id: "anthropic/claude-opus-5-5", input_price: 5, output_price: 25 },
    { id: "deepseek/deepseek-v4", input_price: 0, output_price: 0 },
    { id: "google/gemma-4-31b-it", input_price: 0, output_price: 0, supports_vision: true },
    { id: "nvidia/nemotron-3-ultra-550b-a55b", input_price: 0, output_price: 0, supports_vision: false },
  ]);
  check(
    "filterAndOrderRequestyFreeModels keeps only $0 non-Chinese models",
    orderedRequesty.join("|") === "nvidia/nemotron-3-ultra-550b-a55b|google/gemma-4-31b-it",
    orderedRequesty.join("|"),
  );

  const orderedPollinations = filterAndOrderPollinationsModels([
    { id: "deepseek", supported_endpoints: ["/v1/chat/completions"] },
    { id: "gemini", supported_endpoints: ["/v1/chat/completions"], architecture: { input_modalities: ["text", "image"] } },
    { id: "openai", supported_endpoints: ["/v1/chat/completions"], architecture: { input_modalities: ["text", "image"] } },
    { id: "flux", supported_endpoints: ["/v1/images/generations"] },
  ]);
  check(
    "filterAndOrderPollinationsModels drops Chinese and non-chat models",
    orderedPollinations.join("|") === "gemini|openai",
    orderedPollinations.join("|"),
  );

  const orderedNv = filterAndOrderNvidiaModels([
    { id: "deepseek-ai/deepseek-r1" },
    { id: "qwen/qwen3-235b" },
    { id: "nvidia/nv-embedqa-e5-v5" },
    { id: "nvidia/nemotron-3-ultra-550b-a55b" },
    { id: "meta/llama-3.3-70b-instruct" },
    { id: "google/gemma-4-31b-it" },
  ]);
  check(
    "filterAndOrderNvidiaModels drops Chinese and non-chat models and ranks Nemotron Ultra first",
    orderedNv.join("|") ===
      "nvidia/nemotron-3-ultra-550b-a55b|meta/llama-3.3-70b-instruct|google/gemma-4-31b-it",
    orderedNv.join("|"),
  );

  const expandedConfigs = providerConfigs({
    COHERE_API_KEY: "cohere-trial",
    REQUESTY_API_KEY: "requesty-free",
    OVHCLOUD_ENABLED: "1",
    POLLINATIONS_API_KEY: "poll-free",
    CLOUDFLARE_API_TOKEN: "cf-tok",
    CLOUDFLARE_ACCOUNT_ID: "cf-acct",
  } as unknown as NodeJS.ProcessEnv);
  check(
    "providerConfigs activates Cohere, Requesty, Cloudflare, opt-in OVHcloud, and Pollinations",
    expandedConfigs.map((c) => `${c.id}:${c.apiKey}`).join("|") ===
      "cohere:cohere-trial|requesty:requesty-free|cloudflare:cf-tok|ovhcloud:anonymous|pollinations:poll-free",
    expandedConfigs.map((c) => `${c.id}:${c.apiKey}`).join("|"),
  );
  check(
    "OVHcloud drops weak 20B/30B models and puts Cloudflare ahead of OVHcloud",
    (() => {
      const ovh = expandedConfigs.find((c) => c.id === "ovhcloud");
      return (
        Boolean(ovh) &&
        !ovh!.models.includes("gpt-oss-20b") &&
        !ovh!.models.includes("nemotron3-nano-30b") &&
        expandedConfigs.findIndex((c) => c.id === "cloudflare") <
          expandedConfigs.findIndex((c) => c.id === "ovhcloud")
      );
    })(),
  );
  check(
    "Cloudflare includes free vision Gemma 4 26B alongside Llama 4 Scout and Mistral Small 3.1",
    Boolean(expandedConfigs.find((c) => c.id === "cloudflare")?.models.includes("@cf/google/gemma-4-26b-a4b-it")),
  );

  check(
    "Expanded vision detection handles Gemini vs Gemma-4 on AI Studio, Cloudflare Gemma-4, and Requesty",
    supportsVision("gemini", "gemini-3.8-flash") &&
      supportsVision("gemini", "gemini-4-hydrogen") &&
      !supportsVision("gemini", "gemma-4-31b-it") &&
      supportsVision("cloudflare", "@cf/google/gemma-4-26b-a4b-it") &&
      supportsVision("openrouter", "google/gemma-4-31b-it:free") &&
      supportsVision("openrouter", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free") &&
      !supportsVision("requesty", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning") &&
      supportsVision("cloudflare", "@cf/mistralai/mistral-small-3.1-24b-instruct") &&
      supportsVision("cohere", "command-a-vision-07-2025") &&
      !supportsVision("cloudflare", "@cf/openai/gpt-oss-120b"),
  );

  // Restart-time estimation (`lib/ai/restart.ts`)
  check("parses Groq retry duration 5m58.128s", parseRetryDelayMs("Please try again in 5m58.128s.") === 358_128);
  check("parses Gemini retry duration 34.12s", parseRetryDelayMs("Please retry in 34.12s") === 34_120);
  check(
    "ignores non-retry durations in text",
    parseRetryDelayMs("24 hours quota window exceeded") === null,
  );

  const sampleNow = Date.UTC(2026, 11, 16, 11, 35, 0); // 2026-12-16T11:35:00Z
  check(
    "nextUtcMidnight returns 00:00Z of next UTC day",
    nextUtcMidnight(sampleNow) === Date.UTC(2026, 11, 17, 0, 0, 0),
  );
  check(
    "nextMidnightInTimeZone America/Los_Angeles in Dec (PST=UTC-8) is 08:00Z next day",
    nextMidnightInTimeZone("America/Los_Angeles", sampleNow) === Date.UTC(2026, 11, 17, 8, 0, 0),
  );

  const allBlockedSummary = summarizeRestart(
    [
      {
        id: "openrouter",
        label: "OpenRouter",
        cooling: true,
        cooldownSeconds: 1500,
        coolingUntil: sampleNow + 1_500_000,
        lastOkAt: sampleNow - 10_000_000,
        lastError: "429 Rate limit exceeded: free-models-per-day",
        updatedAt: sampleNow - 300_000,
        strikes: 216,
        demoted: true,
      },
      {
        id: "gemini",
        label: "Google Gemini",
        cooling: true,
        cooldownSeconds: 300,
        coolingUntil: sampleNow + 300_000,
        lastOkAt: sampleNow - 10_000_000,
        lastError: "429 You exceeded your current quota",
        updatedAt: sampleNow - 300_000,
        strikes: 255,
        demoted: true,
      },
      {
        id: "groq",
        label: "Groq",
        cooling: true,
        cooldownSeconds: 300,
        coolingUntil: sampleNow + 300_000,
        lastOkAt: sampleNow - 400_000,
        lastError: "429 Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD). Please try again in 5m58.128s.",
        updatedAt: sampleNow - 300_000,
        strikes: 27,
        demoted: true,
      },
    ],
    sampleNow,
  );
  check(
    "summarizeRestart picks earliest cooling provider (Groq at +300s) over midnight daily resets",
    !allBlockedSummary.readyNow &&
      allBlockedSummary.providerId === "groq" &&
      allBlockedSummary.restartAt === sampleNow + 300_000,
    allBlockedSummary,
  );
  const openRouterInfo = estimateProviderRestart(
    {
      id: "openrouter",
      label: "OpenRouter",
      cooling: false,
      cooldownSeconds: 0,
      lastOkAt: sampleNow - 10_000_000,
      lastError: "429 Rate limit exceeded: free-models-per-day",
      updatedAt: sampleNow - 300_000,
      strikes: 50,
      demoted: true,
    },
    sampleNow,
  );
  check(
    "OpenRouter free-models-per-day stays waiting until 00:00 UTC even after 30m cooldown",
    !openRouterInfo.readyNow && openRouterInfo.restartAt === Date.UTC(2026, 11, 17, 0, 0, 0),
    openRouterInfo,
  );
  check("formatCountdown formats minutes and seconds cleanly", formatCountdown(sampleNow + 342_000, sampleNow) === "5m 42s");

  // Regression: Gemini 429 error mentions "plan and billing details" — must stay quota, not auth/needsAction
  const geminiQuotaErr = new Error(
    'ApiError: {"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details."}}',
  );
  check("Gemini 429 mentioning billing details is classified as quota, not auth", classifyFailure(geminiQuotaErr) === "quota");
  const geminiRestart = estimateProviderRestart(
    {
      id: "gemini",
      label: "Google Gemini",
      supportsVision: true,
      cooling: true,
      cooldownSeconds: 600,
      coolingUntil: sampleNow + 600_000,
      lastOkAt: sampleNow - 10_000_000,
      lastError: geminiQuotaErr.message,
      updatedAt: sampleNow - 60_000,
      strikes: 12,
      demoted: true,
    },
    sampleNow,
  );
  check(
    "Gemini 429 with billing details shows midnight PT daily reset, not needsAction",
    !geminiRestart.needsAction && geminiRestart.restartAt === Date.UTC(2026, 11, 17, 8, 0, 0),
    geminiRestart,
  );

  // Regression: text-only Groq ready must not hide that vision providers are waiting for diagram questions
  const textOnlyReadySummary = summarizeRestart(
    [
      {
        id: "groq",
        label: "Groq",
        supportsVision: false,
        cooling: false,
        cooldownSeconds: 0,
        lastOkAt: sampleNow,
        lastError: null,
        updatedAt: sampleNow,
        strikes: 0,
        demoted: false,
      },
      {
        id: "openrouter",
        label: "OpenRouter",
        supportsVision: true,
        cooling: true,
        cooldownSeconds: 1800,
        coolingUntil: sampleNow + 1_800_000,
        lastOkAt: sampleNow - 10_000_000,
        lastError: "429 Rate limit exceeded: free-models-per-day",
        updatedAt: sampleNow - 60_000,
        strikes: 12,
        demoted: true,
      },
    ],
    sampleNow,
  );
  check(
    "summarizeRestart reports text ready now while visionRestartAt points to OpenRouter UTC midnight",
    textOnlyReadySummary.readyNow &&
      !textOnlyReadySummary.visionReadyNow &&
      textOnlyReadySummary.visionRestartAt === Date.UTC(2026, 11, 17, 0, 0, 0),
    textOnlyReadySummary,
  );
}

{
  // Solution conciseness & scratchpad guard
  const groqStyle =
    "The concept is Ohm's law.\n$$V = IR$$\nSubstituting $I = 2\\,\\mathrm{A}$ and $R = 5\\,\\Omega$ gives $V = 10\\,\\mathrm{V}$.\nTherefore, the answer is B.";
  check("crisp Groq-style solution is not flagged for condensing", !needsCondense(groqStyle));

  const geminiScratchpad =
    "Checking the roots gives $1 + \\sqrt{2}$. Wait, let us re-evaluate the roots of $x^2 - 2x - 1 = 0$. Therefore, the answer is 2.";
  check("scratchpad chatter inside solution_latex is detected", hasScratchpadChatter(geminiScratchpad) && needsCondense(geminiScratchpad));

  const verboseEssay = "Step ".repeat(400);
  check("overly long essay over 1500 chars triggers condensing", needsCondense(verboseEssay));
}

{
  let refused = false;
  let notTooSmall = false;
  try {
    buildPaperMock(realPaper("x", 2025, "Session 1", "22 Jan 2025", "Morning"), "2025|Session 1|2024-01-01|Morning");
  } catch (error) {
    refused = error instanceof RangeError;
    notTooSmall = !(error instanceof PaperTooSmallError);
  }
  check("a paper that is not in the bank is refused", refused && notTooSmall);
}

{
  // Solution completeness validation & display punctuation cleanup
  const bareTherefore =
    "Using Young's modulus $Y = \\frac{\\text{Stress}}{\\text{Strain}}$:\n$$Y = 2 \\times 10^{11} \\times 4$$\nTherefore";
  check(
    "rejects truncated solution ending in bare Therefore",
    solutionCompletenessProblem(bareTherefore, { type: "NUMERICAL", finalAnswer: "8" }) !== null,
  );

  const danglingComma = "From kinematics, $v = u + at$.\nSubstituting values gives $v = 12,$";
  check(
    "rejects solution ending in trailing comma inside math",
    solutionCompletenessProblem(danglingComma, { type: "NUMERICAL", finalAnswer: "12" }) !== null,
  );

  const missingConclusion = "Substitute $r = 2\\,\\mathrm{m}$ into the area formula.\n$$A = \\pi r^2 = 4\\pi$$";
  check(
    "rejects solution ending in bare equation with no concluding statement",
    solutionCompletenessProblem(missingConclusion, { type: "MCQ", finalAnswer: "A" }) !== null,
  );

  const contradictingMcq =
    "Integrate $f(x) = 2x$ from $0$ to $2$ to get $4$.\nTherefore, option (C) is correct.";
  check(
    "rejects MCQ solution whose conclusion contradicts final_answer",
    solutionCompletenessProblem(contradictingMcq, { type: "MCQ", finalAnswer: "B" }) !== null,
  );

  const numericalWithoutDigits =
    "Applying conservation of momentum along the horizontal axis.\nTherefore, the speed is found.";
  check(
    "rejects numerical solution whose concluding line omits the numerical answer",
    solutionCompletenessProblem(numericalWithoutDigits, { type: "NUMERICAL", finalAnswer: "5" }) !== null,
  );

  const completeMcq =
    "Using conservation of energy, $mgh = \\frac{1}{2}mv^2$.\n$$v = \\sqrt{2gh} = 10\\,\\mathrm{m/s}$$\nTherefore, option (B) is correct.";
  check(
    "accepts complete MCQ solution with Therefore line",
    solutionCompletenessProblem(completeMcq, { type: "MCQ", finalAnswer: "B" }) === null,
  );

  const completeNumerical =
    "Using Ohm's law, $V = IR$.\n$$V = 2 \\times 5 = 10\\,\\mathrm{V}$$\nTherefore, the voltage is $10$.";
  check(
    "accepts complete numerical solution with digit in conclusion",
    solutionCompletenessProblem(completeNumerical, { type: "NUMERICAL", finalAnswer: "10" }) === null,
  );

  const completeBonus =
    "Solving yields $x = 2$, which matches none of the printed choices.\nTherefore, the question was withdrawn (BONUS).";
  check(
    "accepts withdrawn BONUS solution",
    solutionCompletenessProblem(completeBonus, { type: "MCQ", finalAnswer: "BONUS", isBonus: true }) === null,
  );

  // Display punctuation & empty $$ block cleanup
  const withOrphanPunct = "We simplify:\n$$a = 0$$, where $a$ is acceleration.\n$$x = 5$$.";
  const attached = attachDisplayPunctuation(withOrphanPunct);
  check(
    "attachDisplayPunctuation pulls trailing comma and period inside $$...$$ and keeps space before inline prose",
    attached === "We simplify:\n$$a = 0,$$ where $a$ is acceleration.\n$$x = 5.$$",
    attached,
  );

  const withEmptyBlocks = "Step 1:\n$$ $$\n$$x = 2$$.\n$$\n$$\nTherefore, $x = 2$.";
  const cleaned = cleanSolutionText(withEmptyBlocks);
  check(
    "cleanSolutionText drops empty $$ blocks and attaches period inside display math",
    cleaned === "Step 1:\n$$x = 2.$$\nTherefore, $x = 2$.",
    cleaned,
  );

  const strayWithParen = "(using \\Delta U=q+w) and (20 J, \\Delta U = 5)";
  const wrappedParen = wrapStrayMath(strayWithParen);
  check(
    "wrapStrayMath keeps unclosed leading ( outside $...$",
    wrappedParen.startsWith("(using $\\Delta U=q+w$)") && !wrappedParen.includes("$("),
    wrappedParen,
  );

  const unicodeWithPunct = normalizeMarkup("(using α = 30°, Δx = 2)");
  check(
    "normalizeMarkup keeps parentheses outside unicode-mathified runs",
    unicodeWithPunct.startsWith("(using $") && unicodeWithPunct.endsWith(")"),
    unicodeWithPunct,
  );

  // Provider model alignment: SambaNova gemma-4 vision & Cloudflare Llama 3.3 text-first
  const configured = providerConfigs({
    NODE_ENV: "test",
    SAMBANOVA_API_KEY: "test",
    SAMBANOVA_ENABLED: "1",
    CLOUDFLARE_API_TOKEN: "test",
    CLOUDFLARE_ACCOUNT_ID: "test-account",
    GITHUB_MODELS_TOKEN: "test-gh-token",
  });
  const samba = configured.find((p) => p.id === "sambanova");
  const cf = configured.find((p) => p.id === "cloudflare");
  check("GitHub Models is sidelined by default even when GITHUB_MODELS_TOKEN is set", !configured.some((p) => p.id === "github"));
  check(
    "SambaNova (when SAMBANOVA_ENABLED=1) puts Meta-Llama-3.3-70B-Instruct first and keeps gemma-4-31B-it out of default vision",
    Boolean(
      samba &&
        samba.models[0] === "Meta-Llama-3.3-70B-Instruct" &&
        !samba.models.includes("gemma-4-31B-it"),
    ),
    samba?.models,
  );
  check(
    "Gemini per-model 429 mentioning plan and billing details does not count as account-wide quota",
    !isAccountWideQuota(
      new Error(
        '429 You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, model: gemini-3.5-flash',
      ),
    ),
  );
  check(
    "cleanSolutionText recovers JSON-unescaped \\f/\\b/\\r and \\\\nCondition before KaTeX",
    cleanSolutionText("Consider \u000crac{1}{2} \\\\nCondition holds for \\\\beta.").includes("\\frac{1}{2}") &&
      !cleanSolutionText("$$x = 1$$ \\\\nCondition").includes("\\nCondition"),
    cleanSolutionText("Consider \u000crac{1}{2} \\\\nCondition holds."),
  );
  check(
    "Cloudflare puts llama-3.3-70b-instruct-fp8-fast ahead of llama-4-scout for text-only questions",
    Boolean(
      cf &&
        cf.models[0] === "@cf/meta/llama-3.3-70b-instruct-fp8-fast" &&
        !supportsVision("cloudflare", cf.models[0]) &&
        cf.models.some((m) => supportsVision("cloudflare", m)),
    ),
    cf?.models,
  );

  const cfAgreementErr = new Error(
    "ProviderError: Cloudflare Workers AI @cf/meta/llama-3.2-11b-vision-instruct: 403 {\"errors\":[{\"message\":\"AiError: Model Agreement: Prior to using this model, you must submit the prompt 'agree'.\"}]}",
  );
  check(
    "Cloudflare 403 Model Agreement is classified as model, not auth",
    classifyFailure(cfAgreementErr) === "model",
  );
  const cfRestart = estimateProviderRestart(
    {
      id: "cloudflare",
      label: "Cloudflare Workers AI",
      supportsVision: true,
      cooling: false,
      cooldownSeconds: 0,
      lastOkAt: null,
      lastError: cfAgreementErr.message,
      updatedAt: Date.now(),
      strikes: 1,
      demoted: false,
    },
    Date.now(),
  );
  check("Cloudflare 403 Model Agreement is not flagged as needsAction", !cfRestart.needsAction, cfRestart);
  check(
    "Out-of-contract completeness rejection is classified as malformed",
    classifyFailure(new Error("Groq answered out of contract: incomplete solution")) === "malformed",
  );

  // ---- Multi-line single-$, raw LaTeX in text, *italic*, and trailing "\" guards ----
  const matBin238Blunder = [
    "Core concept: coefficient of *xn* in product is sum of contributions from each factor.",
    "$\\(1-2x)^{18}=\\sum_{k=0}^{18}\\binom{18}{k}(-2)^k x^k\\)$.",
    "Multiply by $(3-x)^{20}$:",
    "$\\sum \\binom{20}{k}(-1)^k 3^{20-k} x^k$, so coefficient is $\\binom{20}{10} 3^{10}$",
    "Next line closes a multi-line dollar $a + b = \\frac{272}{3}$.",
  ].join("\n");
  check(
    "solutionMarkupProblem rejects MAT-BIN-238 style *italic* and $\\( ... \\)$ / multi-line $",
    solutionMarkupProblem(matBin238Blunder) !== null,
    solutionMarkupProblem(matBin238Blunder),
  );

  const multilineDollar = [
    "Core concept: sum of coefficients.",
    "$(1-2x)^{18} = \\binom{18}{0}",
    "+ \\binom{18}{1}(-2x) = 1$",
  ].join("\n");
  check(
    "latexProblem rejects multi-line single-$ even when total $ count is even",
    latexProblem(multilineDollar) !== null,
    latexProblem(multilineDollar),
  );

  check(
    "katexProblem rejects unwrapped LaTeX commands in prose text segments",
    katexProblem("Core concept: \\binom{18}{2} gives the coefficient.") !== null,
  );
  check(
    "katexProblem rejects Markdown single-asterisk italics like *xn*",
    katexProblem("Core concept: coefficient of *xn* is zero.") !== null,
  );
  check(
    "katexProblem rejects stray \\( inside inline math like $\\(1-2x)^{18}=1$",
    katexProblem("Step 1: $\\(1-2x)^{18}=1$ is broken.") !== null,
  );
  check(
    "cleanSolutionText strips $\\(...\\)$ wrappers and trailing hard-break backslashes",
    cleanSolutionText("Step 1: $\\((1-2x)^{18}=1\\)$ \\\nStep 2: $a=1$ \\") ===
      "Step 1: $(1-2x)^{18}=1$\nStep 2: $a=1$",
    cleanSolutionText("Step 1: $\\((1-2x)^{18}=1\\)$ \\\nStep 2: $a=1$ \\"),
  );

  // ---- Reusing user's saved real paper / mock instead of regenerating ------
  check(
    "isRealPaperTitleForDate matches full and partial real-paper titles without shift collisions",
    isRealPaperTitleForDate("JEE Main 28 Jan 2026 · Evening", "28 Jan 2026 · Evening") &&
      isRealPaperTitleForDate("JEE Main 28 Jan 2026 · Evening · 74/75", "28 Jan 2026 · Evening") &&
      isRealPaperTitleForDate("JEE Main 28 Jan 2026 · Evening · full replica", "28 Jan 2026 · Evening") &&
      !isRealPaperTitleForDate("JEE Main 28 Jan 2026 · Morning", "28 Jan 2026 · Evening") &&
      !isRealPaperTitleForDate("Sunday Full-Length Mock · 75 Q", "28 Jan 2026 · Evening"),
  );

  const savedPapersList = [
    {
      id: "p-custom",
      user_id: null,
      title: "JEE Main 28 Jan 2026 · Evening",
      mode: "practice",
      subject_scope: "Combined PCM",
      question_ids: ["q1", "q2"],
      created_at: "2026-12-18T10:00:00Z",
    },
    {
      id: "p-real",
      user_id: null,
      title: "JEE Main 28 Jan 2026 · Evening",
      mode: "real_paper",
      subject_scope: "January session · PCM",
      question_ids: Array.from({ length: 75 }, (_, i) => `q-${i}`),
      created_at: "2026-12-18T11:00:00Z",
    },
  ];
  check(
    "findSavedRealPaper reuses the user's real_paper entry and ignores custom chapter papers",
    findSavedRealPaper(savedPapersList, "28 Jan 2026 · Evening", 75)?.id === "p-real" &&
      findSavedRealPaper(savedPapersList, "28 Jan 2026 · Morning", 75) === null,
  );

  const nowMs = Date.parse("2026-12-19T03:00:00Z");
  const liveRealMock = {
    id: "m-1",
    title: "JEE Main 28 Jan 2026 · Evening · full replica",
    started_at: "2026-12-19T02:30:00Z",
    duration_sec: 10_800,
    marking_pattern: "2025_2026" as const,
    is_partial: false,
    questions: [],
    answers: {},
    marked: {},
    visited: {},
    current_index: 0,
    updated_at: "2026-12-19T02:45:00Z",
  };
  check(
    "findMatchingActiveRealMock resumes an in-progress real paper mock and skips expired or chapter mocks",
    findMatchingActiveRealMock(liveRealMock, "28 Jan 2026 · Evening", nowMs)?.id === "m-1" &&
      findMatchingActiveRealMock(liveRealMock, "28 Jan 2026 · Morning", nowMs) === null &&
      findMatchingActiveRealMock({ ...liveRealMock, title: "Sunday Full-Length Mock · 75 Q" }, "28 Jan 2026 · Evening", nowMs) === null &&
      findMatchingActiveRealMock({ ...liveRealMock, duration_sec: 600 }, "28 Jan 2026 · Evening", nowMs) === null,
  );

  const savedAttemptsList = [
    {
      id: "att-sunday",
      user_id: null,
      title: "Sunday Full-Length Mock · 75 Q",
      is_partial: false,
      total_marks: 180,
      max_marks: 300,
      correct: 48,
      incorrect: 12,
      unattempted: 15,
      accuracy: 80,
      time_spent_sec: 9000,
      subject_scores: {},
      question_results: [],
      created_at: "2026-12-18T12:00:00Z",
    },
    {
      id: "att-real",
      user_id: null,
      title: "JEE Main 28 Jan 2026 · Evening · full replica",
      is_partial: false,
      total_marks: 210,
      max_marks: 300,
      correct: 55,
      incorrect: 10,
      unattempted: 10,
      accuracy: 85,
      time_spent_sec: 9500,
      subject_scores: {},
      question_results: [],
      created_at: "2026-12-18T13:00:00Z",
    },
  ];
  check(
    "findSavedRealAttempt returns the user's saved report for that date and ignores chapter mocks",
    findSavedRealAttempt(savedAttemptsList, "28 Jan 2026 · Evening")?.id === "att-real" &&
      findSavedRealAttempt(savedAttemptsList, "28 Jan 2026 · Morning") === null,
  );
}

// ---- Google Search indexing: robots.txt & sitemap.xml --------------------
{
  const r = robots();
  const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
  const disallowed = Array.isArray(rule?.disallow) ? rule.disallow : [];
  check(
    "robots.txt points to sitemap.xml, allows /, and blocks private/API routes",
    r.sitemap === `${SITE_URL}/sitemap.xml` &&
      rule?.allow === "/" &&
      DISALLOWED_ROUTES.every((p) => disallowed.includes(p)),
  );

  const entries = sitemap();
  const urls = entries.map((e) => e.url);
  check(
    "sitemap.xml covers every public indexable route and excludes private routes",
    entries.length === INDEXABLE_ROUTES.length &&
      urls.includes(SITE_URL) &&
      urls.includes(`${SITE_URL}/chapters`) &&
      urls.includes(`${SITE_URL}/mock`) &&
      urls.includes(`${SITE_URL}/generate`) &&
      urls.includes(`${SITE_URL}/analytics`) &&
      !urls.some((u) => /\/admin|\/api\/|\/mock\/run|\/paper\//.test(u)),
  );

  const icon48 = readFileSync("public/icons/icon-48.png");
  const icon96 = readFileSync("public/icons/icon-96.png");
  const faviconIco = readFileSync("public/favicon.ico");
  check(
    "Google Search favicon assets exist in 48px multiples and multi-size .ico",
    icon48.readUInt32BE(16) === 48 &&
      icon48.readUInt32BE(20) === 48 &&
      icon96.readUInt32BE(16) === 96 &&
      icon96.readUInt32BE(20) === 96 &&
      faviconIco.length > 1000,
  );
}

async function runAsyncChecks() {
  // ---- AI request deadline enforcement (prevents /api/solutions/worker 504) ---
  {
    let exhaustedRejected = false;
    try {
      await withTimeout(async () => "never", Date.now() + 500);
    } catch (err) {
      exhaustedRejected = err instanceof AiDeadlineError;
    }
    check("withTimeout immediately rejects with AiDeadlineError when <1.5s budget remains", exhaustedRejected);

    let stalledAbortedByDeadline = false;
    const start = Date.now();
    try {
      await withTimeout(
        () => new Promise<string>((resolve) => setTimeout(() => resolve("too-late"), 5_000)),
        start + 1_650,
      );
    } catch (err) {
      stalledAbortedByDeadline = err instanceof AiDeadlineError && Date.now() - start < 2_500;
    }
    check("withTimeout aborts stalled SDK work at deadlineAt with AiDeadlineError", stalledAbortedByDeadline);

    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "test-deadline-key";
    let genRejectedDeadline = false;
    try {
      await generateJson({
        prompt: "test",
        schema: { type: "OBJECT" } as never,
        deadlineAt: Date.now() + 500,
      });
    } catch (err) {
      genRejectedDeadline = err instanceof AiDeadlineError;
    } finally {
      if (prevKey === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevKey;
    }
    check("generateJson aborts with AiDeadlineError before hitting providers when budget is spent", genRejectedDeadline);

    // When Provider 1 times out twice (504), cool it and fall back immediately to Provider 2 within budget.
    __resetAiState();
    const origFetch = globalThis.fetch;
    const prevEnv = {
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
      CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
      AI_PROVIDER_ORDER: process.env.AI_PROVIDER_ORDER,
    };
    process.env.GROQ_API_KEY = "test-groq";
    process.env.CLOUDFLARE_API_TOKEN = "test-cf-token";
    process.env.CLOUDFLARE_ACCOUNT_ID = "test-cf-acct";
    process.env.AI_PROVIDER_ORDER = "groq,cloudflare";

    let groqCalls = 0;
    let cfCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.groq.com")) {
        groqCalls += 1;
        return new Response(JSON.stringify({ error: { message: "Gateway timeout" } }), {
          status: 504,
          headers: { "Content-Type": "application/json" },
        });
      }
      cfCalls += 1;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ solution_latex: "Step 1: $x=1$.\nTherefore, $x=1$.", final_answer: "1" }) } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    let fallbackOk = false;
    try {
      const res = await generateJson<{ solution_latex: string; final_answer: string }>({
        prompt: "test",
        schema: {
          type: "OBJECT",
          properties: { solution_latex: { type: "STRING" }, final_answer: { type: "STRING" } },
          required: ["solution_latex", "final_answer"],
        } as never,
        deadlineAt: Date.now() + 30_000,
      });
      fallbackOk = res.provider === "cloudflare" && groqCalls === 2 && cfCalls === 1;
    } finally {
      globalThis.fetch = origFetch;
      __resetAiState();
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    check(
      "generateJson cools a twice-timed-out provider and falls back to the next healthy provider within deadline",
      fallbackOk,
      { groqCalls, cfCalls },
    );
  }

  console.log(failures === 0 ? "\nALL ENGINE TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

void runAsyncChecks();
