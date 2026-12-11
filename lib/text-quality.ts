/**
 * Can this statement be shown to a student?
 *
 * The bank was built from PDFs whose text layer is not reliable: some pages are
 * two-column scans with a watermark over the text, so the extracted string
 * arrives with the exam banner baked in ("JEEMain 2024 (Online) 4th April
 * Evening Shift") and with fragments of watermark text dropped between words
 * ("which passes over ae i a light frictionless pulley", "the paeiae horizontal
 * level"). A reader cannot repair those by looking harder — the words were
 * never in the extraction.
 *
 * The structural checks below are exact: a banner is a banner, `==` is not
 * physics, `eee` is not a word. The interesting one is `unknown_words`, which
 * needs a dictionary: the fragments (`paeiae`, `cenenat`, `icra`, `nz`) are not
 * English words, while the real wording of a question almost always is, even
 * when it is technical ("frictionless", "calorimetry", "isothermal"). So the
 * rule is deliberately conservative — lower-case non-words of five letters or
 * fewer, because a capitalised token is a name or a unit far more often than it
 * is dust, and technical vocabulary ("diborane") is legitimately missing from a
 * general dictionary. Wrongly hiding a good question is worse than showing a
 * doubtful one, so this is tuned to what OCR dust actually looks like; a
 * question that trips it is visible in the Text quality list and can be fixed.
 *
 * This module is pure. The dictionary is passed in so the rules can be tested
 * against a known word set instead of a one-megabyte file.
 */

export type IssueCode =
  | "exam_header"
  | "shift_header"
  | "junk_prefix"
  | "unknown_words"
  | "noise_letters"
  | "broken_math"
  | "punctuation";

export interface TextIssue {
  code: IssueCode;
  /** The evidence: the tokens, the fragment, the banner — so the admin can judge. */
  detail: string;
}

/** Units and symbols that are legitimately not in a dictionary of English. */
const ALLOWED_TOKENS = new Set(
  `cm kg km mm nm pm fm ms ns hz khz mhz ghz rad mol pa kpa mpa ev mev kev ohm amp ma kw kwh
   joule newton watt volt kelvin celsius gram metre meter litre liter sec min rpm rms emf dc ac si
   cgs mks ph poh led crt ccd mosfet bjt pn npn pnp rlc lcr rc lr nta jee pyq neet iit nit kgf dyne
   erg atm bar torr psi cal kcal btu ampere coulomb farad henry tesla weber siemens steradian lumen
   lux becquerel gray sievert katal mole molar molal molality molarity cosec lim deg max min
   alpha beta gamma delta epsilon theta lambda rho sigma tau phi chi psi omega mu nu
   aq aqs std conc dil sat ppt vol wt eq oxid red oxidised reduced cat stp ntp rt liq calc
   ref tab nos viz resp temp const coeff eff init final net tot avg approx ans soln
   mg ml kl dl cl mmol ppm ppb upto anhyd di tri mono bi tetra penta hexa iso neo ortho meta
   para cis trans ene yne oic ous ide ate ite hydr carb oxy nitro sulpha sulfo
   de di bi tri multi mono tetra penta hexa iso neo ortho meta anti syn non pre post semi sub
   esu statvolt abamp`
    .split(/\s+/)
    .filter(Boolean),
);

/**
 * Two-letter tokens are checked against this list rather than the dictionary:
 * the dictionary contains dozens of obscure two-letter strings ("ae", "ge"), and
 * those are exactly what a watermark leaves behind between two real words.
 */
/** Roman numerals and abbreviations are list markers, not words — they open
 * half the "Match List I with List II" questions in Chemistry. */
const LIST_MARKERS = new Set(
  `i ii iii iv v vi vii viii ix x xi xii a b c d e f g h j k l m n o p q r s t u w
   vs etc approx ans sol fig no nos eg ie resp`
    .split(/\s+/)
    .filter(Boolean),
);

const KNOWN_TWO_LETTER = new Set(
  `of in to is it at on by or as an be we he if no so up do go my us am me ox ax
   kg cm mm nm km ms ns hz pa ma dc ac si ph ev mv kv gw mw kw nw n n m m m s s`
    .split(/\s+/)
    .filter(Boolean),
);

/** Words that legitimately begin a sentence in lower case are not junk. */
const SENTENCE_STARTERS = /^\s*(?:if|in|a|an|the|two|three|four|five|six|a|assume|consider|find|what|which|when|at|for|from|on|let|calculate|determine|given|here|now|one|during|after|before|as|by|it|its)\b/i;

function visible(statement: string): string {
  return statement
    // "4th April" is a date, not the word "th".
    .replace(/\b\d+(?:st|nd|rd|th)\b/gi, " ")
    // "co-prime", "grand-prix", "de-Broglie": hyphenated compounds are one word
    // to the reader and two to a dictionary, so they are not judged at all.
    .replace(/\b[A-Za-z]+(?:-[A-Za-z]+)+/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\$[^$]*\$/g, " ")
    .replace(/\\\([\s\S]*?\\\)/g, " ")
    .replace(/\\\[[\s\S]*?\\\]/g, " ");
}

function words(text: string): string[] {
  return text.match(/[A-Za-z][A-Za-z']*/g) ?? [];
}

/**
 * The exam banner as it survives extraction: "JEEMain 2024 (Online) 4th April
 * Evening Shift". The year, date and shift are already columns on the row, so
 * this text is pure duplication — and a reliable sign that the statement was
 * copied out of a page rather than written.
 */
export function stripExamHeader(statement: string): string {
  return statement
    .replace(
      /^\s*JEE\s*Main\s*\d{4}\s*[([][^)\]]*[)\]]\s*(?:\d{1,2}(?:st|nd|rd|th)?\s+\w+\s+(?:Morning|Evening)\s+(?:Shift|Slot)\s*)?/i,
      "",
    )
    .replace(/^\s*(?:Morning|Evening)\s+(?:Shift|Slot)\s*/i, "")
    .replace(/^\s*[^A-Za-z0-9$"(]+/, "");
}

export function textIssues(statement: string, dictionary: Set<string>): TextIssue[] {
  const issues: TextIssue[] = [];
  const raw = statement.trim();
  if (raw.length < 12) {
    return [{ code: "junk_prefix", detail: "statement is empty or shorter than a sentence" }];
  }

  if (/^\s*JEE\s*Main\b/i.test(raw)) {
    issues.push({
      code: "exam_header",
      detail: (raw.match(/^\s*JEE\s*Main[^.]{0,40}/i)?.[0] ?? "JEEMain").trim(),
    });
  } else if (/^\s*(?:Morning|Evening)\s+(?:Shift|Slot)\b/i.test(raw)) {
    issues.push({ code: "shift_header", detail: raw.slice(0, 32) });
  }

  // A numerical question may open with its blank ("____ grams of …"), which is
  // punctuation to this check but perfectly correct to a student.
  const opensWithBlank = /^\s*_{2,}/.test(raw);
  if (
    (!opensWithBlank && /^[\s;,.=|\-~_>*#]+/.test(raw)) ||
    (!SENTENCE_STARTERS.test(raw) && /^\s*[a-z]/.test(raw))
  ) {
    issues.push({ code: "junk_prefix", detail: raw.slice(0, 40) });
  }

  const plain = visible(raw);

  // "___ cm" is how a numerical question prints its blank, so underscores are
  // only suspicious when they are welded onto a word ("Ris___m", "distance__-s").
  const broken = plain.match(/==|--_|\?\?|\|\||~~|\^\^|[A-Za-z0-9]_{1,}|_{1,}[A-Za-z0-9]/);
  if (broken) issues.push({ code: "broken_math", detail: `"${broken[0]}"` });

  // Punctuation is not checked. Every "broken punctuation" the audit found was
  // really a list separator whose maths had been blanked out above
  // ("; (A) … ; (B)"), and commas separate values in half the Chemistry bank.

  const noise: string[] = [];
  const unknown: string[] = [];
  for (const rawToken of words(plain)) {
    // "…substance 'x'…" — the quote belongs to the sentence, not the word.
    const token = rawToken.replace(/^'+|'+$/g, "");
    const lower = token.toLowerCase();
    if (lower.length < 2 || lower.length > 8) continue;
    // Units, symbols and list markers are not English words and not noise either.
    if (ALLOWED_TOKENS.has(lower) || LIST_MARKERS.has(lower)) continue;
    // A capitalised token is a name, a unit or a sentence opening far more often
    // than it is dust: "Joule", "Bohr", "III" and "Skg"-shaped fragments are not
    // evidence, and "Caen" is rare enough to let pass.
    if (token[0] !== token[0].toLowerCase()) continue;
    if (/^(.)\1{2,}$/.test(lower) || (lower.length <= 3 && !/[aeiouy]/.test(lower))) {
      noise.push(token);
      continue;
    }
    // Only short tokens are judged against the dictionary. Technical vocabulary
    // ("diborane", "conductometric") is legitimately absent from it, and long
    // words are where that vocabulary lives; OCR dust is short.
    if (lower.length > 5) continue;
    // "van't Hoff" and "Bohr's" are words with a possessive tail, not new words.
    const stem = lower.split("'")[0];
    if (stem.length < 2) continue;
    if (stem.length === 2 ? KNOWN_TWO_LETTER.has(stem) : dictionary.has(stem)) continue;
    unknown.push(token);
  }

  if (noise.length) {
    issues.push({ code: "noise_letters", detail: [...new Set(noise)].slice(0, 4).join(", ") });
  }
  const distinctUnknown = [...new Set(unknown.map((t) => t.toLowerCase()))];
  if (distinctUnknown.length) {
    issues.push({ code: "unknown_words", detail: distinctUnknown.slice(0, 5).join(", ") });
  }

  return issues;
}

export function isReadable(statement: string, dictionary: Set<string>): boolean {
  return textIssues(statement, dictionary).length === 0;
}

const LABELS: Record<IssueCode, string> = {
  exam_header: "exam banner left in the text",
  shift_header: "shift banner left in the text",
  junk_prefix: "text starts with fragments, not a sentence",
  unknown_words: "words that are not English",
  noise_letters: "OCR noise (repeated or vowel-less letters)",
  broken_math: "broken symbols",
  punctuation: "broken punctuation",
};

export function issueLabel(code: IssueCode): string {
  return LABELS[code] ?? code;
}

/** One line for a list: "words that are not English (paeiae, cenenat) · broken symbols (==". */
export function issueSummary(issues: TextIssue[]): string {
  return issues.map((issue) => `${issueLabel(issue.code)} (${issue.detail})`).join(" · ");
}
