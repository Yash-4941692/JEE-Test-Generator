# Bulk JSON import — exact contract

Admin → **Manage Questions** → **Bulk JSON import**, or `POST /api/admin/publish` with
`{ "questions": [ … ] }` and an `Authorization: Bearer <supabase access token>` header.

In that dialog you can **drop or choose a `.json` file** instead of pasting. The file is read in the
browser, previewed exactly like pasted text (counts, difficulty mix, chapters, unknown names) and only
sent when you press Import — nothing is uploaded before that. A bare array, a single question object,
or the `{ "questions": [ … ] }` envelope are all accepted; one file must be under 8 MB.

Max **500 questions per request**. The whole batch is validated first: if any question fails,
**nothing** is written and you get `422` with a per-index error list.

## The one thing that trips people up: `type`

The database stores exactly two values:

| `type` | Meaning |
| --- | --- |
| `"MCQ"` | single-correct multiple choice, needs `options_json` with A–D |
| `"NUMERICAL"` | integer / decimal answer, **no** `options_json` |

`"NUMERICAL"` is the canonical spelling. The importer now normalises case and common synonyms
instead of silently coercing them to MCQ, so these all work:

`NUMERICAL`, `Numerical`, `numerical`, `NUMERIC`, `NUM`, `INTEGER`, `NAT`, `NON_MCQ`, `Subjective`, `SA`

MCQ synonyms: `MCQ`, `Multiple Choice`, `Single Correct`, `SCQ`, `Objective`.
A missing/unknown `type` is inferred from `options_json`: two or more options → MCQ, otherwise numerical.

> Older builds compared with `=== "NUMERICAL"`, so `"Numerical"` became an MCQ with no options and
> failed with *"MCQ needs at least two options"*. That bug is fixed in `lib/question-type.ts`.

## Required fields

| Field | Type | Rules |
| --- | --- | --- |
| `subject` | string | exactly `Physics`, `Chemistry` or `Mathematics` |
| `chapter` | string | an official chapter of that subject — see [CHAPTERS.md](./CHAPTERS.md). The list is the one used by the chapter-wise PYQ set at pdf.questions.examgoal.com/past-years/jee/jee-main. Case, punctuation, `&`, plurals and a leading "The" are forgiven, the NCERT title is read as the chapter it means (`Amines` is stored as `Compounds Containing Nitrogen`) and the app's own older names still work (`Atomic Structure` → `Structure of Atom`). A name that covers two chapters (`Kinematics`, `Optics`, `Equilibrium`) is rejected with the chapters it could mean — split that file. Anything else unknown is rejected too |
| `statement_latex` | string | ≥ 5 characters; LaTeX maths in `$…$` (inline) or `$$…$$` (display). `**text**` renders bold in the app and in exported PDFs |
| `type` | string | see above |
| `correct_answer` | string | **required, never guessed.** MCQ: the letter `A`–`D`. Numerical: the printed value, e.g. `1.3` |
| `year` | number | 2002–2100 (hidden in papers, kept in the DB) |
| `session` | string | `Session 1` (January) or `Session 2` (April); anything else falls back to Session 1 |
| `difficulty` | string | `Easy`, `Moderate` or `Hard`. Case and common synonyms are accepted: `Medium`/`Average`/`2` → Moderate, `Difficult`/`Tough`/`Advanced`/`3` → Hard, `Simple`/`Basic`/`1` → Easy. Recognised values are stored verbatim in meaning; anything unrecognised falls back to Moderate |

## Optional fields

| Field | Default |
| --- | --- |
| `id` | generated `PHY-2023-S1-1A2B3C4D` from subject + year + session + statement |
| `options_json` | `{}` — for MCQ must contain at least two of `A`, `B`, `C`, `D` (non-empty); ignored for numerical |
| `solution_latex` | `""` |
| `solution_status` | inferred: printed solution → `official`, none → `none` |
| `exam_date`, `shift` | `""` — hidden from papers, kept in the DB |
| `concept`, `concept_cluster` | `""` |
| `diagram_urls`, `diagram_status` | `[]`, `none` |
| `source_ref` | `""` |

## Minimal examples

```json
[
  {
    "subject": "Physics",
    "chapter": "Units and Measurements",
    "type": "MCQ",
    "statement_latex": "A new unit $(\\alpha)$ of length is chosen such that it equals the speed of light in vacuum. Distance between Venus and Earth in terms of $\\alpha$ if light takes 6 min 40 s is",
    "options_json": { "A": "$9\\times10^{11}$ m", "B": "$1.2\\times10^{11}$ m", "C": "$2\\times10^{12}$ m", "D": "$5\\times10^{11}$ m" },
    "correct_answer": "B",
    "year": 2026,
    "session": "Session 2",
    "difficulty": "Moderate"
  },
  {
    "subject": "Physics",
    "chapter": "Units and Measurements",
    "type": "NUMERICAL",
    "statement_latex": "The radius of a sphere is $(7.50 \\pm 0.85)$ cm. The percentage error in its volume, to the nearest integer, is ____.",
    "correct_answer": "34",
    "year": 2021,
    "session": "Session 1",
    "difficulty": "Hard"
  }
]
```

## Errors

`422` → `{ "error": "3 question(s) failed validation.", "errors": [{ "index": 0, "id": "…", "message": "…" }] }`

Messages you can get: invalid subject · not an official chapter · statement empty · *MCQ needs at least
two options* · *official answer is required* · year out of range. The importer reports the first failure
per question, indexed from 0.
