# Fux your JEE — JEE Main PYQ Paper Generator & Smart Mock Test Platform

A production full-stack platform for **JEE Main (Physics · Chemistry · Mathematics)** built with Next.js App Router, TypeScript, Tailwind CSS, Supabase (Postgres + Auth + Storage) and Google Gemini for on-demand, answer-key-verified worked solutions.

Students select chapters from the official 54-unit NTA syllabus, generate targeted papers from **authentic previous-year questions**, attempt a full NTA-pattern CBT every Sunday, and analyse chapter-wise performance and PYQ frequency. Questions enter the bank through a validated Bulk JSON import or manual entry — with no AI-fabricated questions ever; the AI is reserved for what students need, namely a worked solution under any question once answers are revealed.

---

## 1. Live status of this build

| Piece | State |
| --- | --- |
| Supabase project | `vrjelxrbuvynpbcjwmcn` (`JEE-Main-Paper-Generator`, ap-south-1) |
| Schema, RLS, views, storage bucket | **Applied** — see `supabase/migrations/0001_init.sql` |
| Next.js app | Complete, `npm run build` passes |
| AI worked solutions (student side) | Live — written once, proven against the printed answer key, then kept for every reader; a student votes once and the text is removed only when "not correct" outnumbers "correct" |
| Google OAuth | Code complete — provider must be enabled in your Supabase project (see §4) |
| Question bank | **Empty by design** (see §9 Authenticity policy) |
| Live site | **https://fuxjee.vercel.app** (Vercel project `fuxjee`, hobby plan) |

> The app never seeds invented questions. Every PYQ in the bank must come from an official paper via the Admin Panel.

---

## 2. Tech stack

- **Next.js 15 (App Router)** + **TypeScript** + **Tailwind CSS** (responsive, dark/light theme)
- **KaTeX** for all mathematics, physics and chemistry typesetting (`components/math-text.tsx`)
- **Chart.js / react-chartjs-2** for progression, accuracy and subject charts
- **Native browser print** for the three A4 PDF exports — the print engine lays out KaTeX itself, so the file is vector text (sharp at any zoom, searchable) and mathematics can never be mis-rendered by a rasteriser
- **Supabase**: PostgreSQL with Row-Level Security, Auth (Google + email magic link), Storage bucket `question-diagrams`
- **Gemini API** (`@google/genai`, server-side only) for student-facing worked solutions, with a deterministic answer-key check in front of every result

---

## 3. Run locally

```bash
npm install
cp .env.example .env.local   # or edit the existing .env.local
npm run dev                  # http://localhost:3000
```

`.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://vrjelxrbuvynpbcjwmcn.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon / publishable key>
GEMINI_API_KEY=<your key>          # server only — never NEXT_PUBLIC_
# GEMINI_MODEL=gemini-3.5-flash    # optional pin: tried first, built-in list still backs it up
SOLUTION_TOKEN_SECRET=<random hex>  # must match public.app_config.solution_token

# Optional: more models to fall back to. Any one of these is enough to survive
# Gemini being rate-limited; each needs only its key.
GROQ_API_KEY=                       # console.groq.com        (free)
CEREBRAS_API_KEY=                   # cloud.cerebras.ai       (free)
OPENROUTER_API_KEY=                 # openrouter.ai           (free models, :free suffix)
MISTRAL_API_KEY=                    # console.mistral.ai      (free tier)
TOGETHER_API_KEY=                   # api.together.ai         (free models)
DEEPSEEK_API_KEY=                   # platform.deepseek.com
GITHUB_MODELS_TOKEN=                # github.com/marketplace/models (PAT with models:read)

AI_PROVIDER_ORDER=gemini,groq,cerebras   # optional; default is gemini first
```

### AI providers

The app never talks to one vendor directly. `lib/ai` keeps an ordered list of
providers, asks them in turn, and only gives up when all of them are busy:

- **One contract.** `lib/ai/schema.ts` turns the caller's JSON schema into both a
  real `responseSchema` (Gemini) and a written contract (everyone else), then
  validates the answer against it. A provider that returns the wrong shape is
  treated as a failed attempt, not as a bad solution.
- **One prompt.** The solution prompt, the repair prompt and the answer-judge
  prompt live in `lib/solution-writer.ts` and are provider-independent.
- **Load and error management.** `429`/quota rests a provider for 60 s, `5xx` and
  timeouts for 15 s, a bad key for 10 min, a retired model never again — and the
  next provider is tried immediately. Health is per server instance and only a
  hint; it never blocks a request.
- **Adding a fifth model** is two environment variables and a redeploy; the admin
  panel's **AI providers** card shows what is configured, what answered last and
  who is resting.

Where the providers sit, and whose models they serve by default:

| Provider | Company | Default models | Free tier in Dec 2026 |
| --- | --- | --- | --- |
| Groq | Groq (US, Mountain View) | `openai/gpt-oss-120b`, `gpt-oss-20b` | standing, ~30 req/min · 8k tok/min |
| Gemini | Google (US) | Gemini 3.5 Flash family | standing, needs no card |
| OpenRouter | OpenRouter (US, NYC) | current non-Chinese `:free` ids | 20 req/min · 50/day (1,000 after $10 once) |
| NVIDIA NIM | NVIDIA (US) | Llama 3.3 70B, Nemotron Super 49B | free developer program, no card |
| Cloudflare Workers AI | Cloudflare (US) | Llama 3.3 70B fp8, 3.1 8B | 10,000 Neurons/day, resets 00:00 UTC |
| Together | Together (US) | Llama 3.3 Turbo Free | limited free models |
| Cerebras | Cerebras (US) | — | **sidelined**: one-off trial credit, needs a card |
| Mistral | Mistral (France) | — | **sidelined**: API needs a subscription (402) |
| DeepSeek | DeepSeek (China) | — | opt-in only, and labelled "(China)" |

GitHub Models is gone: GitHub retired the playground, catalogue and inference API
on 30 July 2026, so the provider has been removed rather than left to fail.

A *sidelined* provider is skipped even when its key is present — it is not a
fallback if it cannot answer. `<ID>_ENABLED=1` (or naming it in
`AI_PROVIDER_ORDER`) brings it back.

OpenRouter is a marketplace rather than a model maker: the models above are what
the app asks it for by default. Chinese-hosted models (DeepSeek, Qwen) are not in
any default chain; `OPENROUTER_MODEL` can add them, and the DeepSeek provider is
labelled "(China)" wherever it shows up.

#### Free tiers are a budget, not a promise

Every provider here runs on a free plan, and the ceilings differ by an order of
magnitude — a few hundred requests a day on Gemini's flash models, about a
thousand on Groq, fifty on OpenRouter without credits. A large backfill is
therefore a multi-day job by design, not a bug: `solution_jobs` records every
attempt, and a question that could not be answered goes back to `pending`
instead of being lost.

#### Which provider is tried first

Not a fixed list. Three tiers, re-evaluated on every call:

1. **Working** — the one that answered *most recently* goes first, so a run that
   Groq has already answered stays on Groq rather than paying for a
   quota-exhausted Gemini on every question.
2. **Demoted** — ten provider-level failures in a row (`DEMOTE_AFTER`) and it
   goes behind every working provider; fewer strikes is reached sooner. It stays
   in the chain, because the others may fail too. One success resets it.
3. **Resting** — cooling down after a 429/402/5xx; the soonest to return is tried
   first. Resting is a certainty, demotion is a suspicion, so resting goes last.

The streak and the cool-down live in `ai_provider_health`, not in memory, because
Vercel hands out a new instance whenever it likes and an in-memory map would
start every provider at zero strikes each time.

The two failure notes that show up in that table mean different things:

- **"Every AI provider is busy or rate-limited right now"** — every key is spent.
  Wait for the cooldown, or add one more free key; nothing is wrong with the code.
- **"The written solution would not render"** — a model answered and agreed with
  the printed answer key, but wrote KaTeX the renderer rejects. The solution is
  withheld rather than shown broken, and retried later with the repair prompt.

### Bonus (withdrawn) questions

Some papers withdraw a question and award its marks to everyone; the imported key
says `Bonus` (28 rows in this bank). Every place that compares an answer has to
know that, because the obvious behaviours are all wrong for one:

- **Scoring.** A student's "C" is not compared with the word "Bonus". The result
  is full marks to every candidate, attempted or not, flagged `bonus: true`, so
  the card reads *Bonus* instead of *Correct* or *Incorrect*.
- **The solution.** There is no key to agree with, so the writer is not asked to
  match one — it is told the question was withdrawn, told to show the working and
  which option it supports, and told to end by saying the marks went to all. The
  render gate still applies: a formula KaTeX refuses is still withheld.
- **The card and the PDF.** "Answer: Bonus (awarded to every candidate)" in the
  key, a `Bonus` badge on the question, and the same wording on the admin bank.

`isBonusAnswer()` in `lib/scoring.ts` is the single test — `Bonus`, `Dropped`,
`All`, `—` — so nothing else has to guess.

### Re-setting a solution the owner has read

A model can put correct LaTeX in the middle of a sentence without the `$` that
would make it typeset — `\Delta U_{YX}=-\Delta U_{XY}` printed as those
characters. `wrapStrayMath` (in `lib/math-segments.ts`) supplies the missing
delimiters on the way in *and* on the way out, so stored text and the 6,000
solutions written before this existed both read correctly.

Two shapes cover almost all of it, and both are repaired before the text is
stored *and* before it is displayed: the missing dollars above, and a command
escaped twice (`\\Delta` instead of `\Delta`, which KaTeX reads as a line break
followed by the word "Delta" — 407 stored solutions had that). Real row breaks
inside an `aligned` block are left alone.

For the cases no regular expression fixes, every row in **Admin → Written
solutions** carries **Improve formatting** with a box for the owner's own
instruction ("show every algebra step"), and the owner sees the same button next
to the solution on the question itself, so it is wherever he is reading. That calls `POST
/api/admin/solutions/rewrite`, which re-sets the text and writes it back to
`questions` — same numbers, same conclusion. The server compares the digit
sequence before and after and stores the result as **unverified** if a digit
moved or the answer no longer matches the printed key. The official (NTA)
solutions are never rewritten.

Production build:

```bash
npm run build && npm start
```

`GEMINI_API_KEY` (and any other provider key) and `SOLUTION_TOKEN_SECRET` are read **exclusively** on the server —
inside `/api/solutions`, `/api/solutions/worker`, `/api/admin/ai-status` and `lib/ai/*`. None is ever bundled into
client JS.

---

## 4. Authentication setup

The app supports **Sign in with Google** and **email magic links** (both via Supabase Auth), plus a **guest mode** that needs no account.

1. **Enable Google** (required for the Google button): create an OAuth 2.0 client in Google Cloud Console, then in Supabase → *Authentication → Providers → Google* paste the Client ID/Secret. Add this authorised redirect URI:
   `https://vrjelxrbuvynpbcjwmcn.supabase.co/auth/v1/callback`
2. **Redirect URLs** already configured for this project:
   - `http://localhost:3000/**`
   - `http://127.0.0.1:3000/**`
   - `https://**.e2b.app/**` (preview sandboxes)
   - `https://*.vercel.app/**`
   - `https://fuxjee.vercel.app/**` (production site, already added; site URL is set to it)
   Add any new production domain when you deploy.
3. Sign-in completes **in the browser** (`/auth/callback` exchanges the PKCE code client-side), so it works behind proxies and CDNs.

### Guest mode vs. signed-in mode

| Data | Guest | Signed in |
| --- | --- | --- |
| Questions (read-only) | Supabase | Supabase |
| Selected chapters | `localStorage` | `user_profiles.selected_chapters` |
| Marking pattern | `localStorage` | `user_profiles.marking_pattern` |
| Active mock (autosaved) | `localStorage` | `active_mocks.mock_state` |
| Generated papers | `localStorage` | `generated_papers` |
| Mock history | `localStorage` | `mock_attempts` |

On first sign-in the app detects local guest data and offers a one-click **“Merge into my account”** (chapters, papers, attempts, in-progress mock).

---

## 5. Admin access

Adminship is driven by an **email allow list**, not by a manual RPC:

| Piece | What it does |
| --- | --- |
| `public.admin_allowlist(email, note, created_at)` | Emails that are always administrators |
| `bootstrap_admin` trigger | Sets `is_admin = true` on profile insert when the email is allow-listed |
| `tg_guard_profile_admin` | Keeps `is_admin` read-only for ordinary users |

The owner account `yash4941692@gmail.com` is seeded in `supabase/migrations/0002_admin_allowlist_and_display_name.sql`
and is already admin.

To add another admin (you must already be one), in the SQL editor:

```sql
insert into public.admin_allowlist (email, note) values ('friend@example.com', 'co-admin') on conflict (email) do nothing;
update public.user_profiles set is_admin = true where lower(email) = 'friend@example.com';
```

Or promote an existing profile directly:

```sql
update public.user_profiles set is_admin = true where email = 'you@example.com';
```

Only `is_admin = true` users see the **Admin Panel** tab, and **RLS rejects** all
question/storage writes from everyone else.

There is **no self-service path to admin** — not a button, not an RPC, not a hint on the
page. A signed-in non-admin who opens `/admin` is told that the area is restricted and
nothing more. The role is granted in the database, by whoever owns the project, one row at
a time (the `update … set is_admin = true` above). Migration `0013` retires the old
`claim_admin()` bootstrap function for exactly this reason: a privilege that grants itself
is not a privilege.

### Display name

`user_profiles.display_name` is what the UI calls you. The app falls back to the Google
`full_name`, then to a tidied email local part (`yash4941692@…` → `Yash`). Users can change it
any time from the account menu (**Edit my name**).

---

## 6. Admin Panel → how questions get published

### Two routes in, and only two

There is **no AI extraction in the app**. A question is published only from:

1. **Bulk JSON import** — paste or upload an array of question objects; the server validates every row
   (official NTA chapter, printed answer, type, year) before it touches the database. Contract:
   **[docs/BULK-JSON.md](docs/BULK-JSON.md)**, chapter list: **[docs/CHAPTERS.md](docs/CHAPTERS.md)**.
2. **Manual entry** — one question at a time in the admin form, with the same validation.

A row is rejected (HTTP 422 with `{index, id, message}`) unless it has a valid official chapter, a non-empty
`statement_latex`, a printed answer and — for an MCQ — its options. The chapter check is on *meaning*, not
spelling: the NCERT title is read as the chapter it means (`Amines` → **Compounds Containing Nitrogen**),
the app's older names still work (`Atomic Structure` → **Structure of Atom**), while a name that covers two
chapters (`Kinematics`, `Optics`, `Equilibrium`) is refused with both names suggested instead of guessing. `docs/CHAPTERS.md` is generated from `lib/syllabus.ts` (`npm run docs:chapters`) and
`npm test` fails if the page and the importer ever disagree. `review_flags`-style guessing is gone:
what is imported is exactly what was imported.

Missing figures stay `missing_original` and are **never** replaced with AI-drawn illustrations; attach the
original figure through the form (WebP in the `question-diagrams` bucket) when you have it.

`source_ref` keeps `year · date · shift · page · file` for admin/analytics only — the question paper and the
printed PDFs **never** show the year, session, date or shift.

### 6.0b Bulk JSON import

Produce questions anywhere — a script, a spreadsheet, another model — then drop the `.json` file (or
paste it) into **Manage Questions → Bulk JSON import**. The file is read in the browser and previewed
before anything is sent, so a chapter-sized file never has to be copied through the clipboard. The full contract — exact `type` values,
required fields, chapter names and error messages — is in **[docs/BULK-JSON.md](docs/BULK-JSON.md)**,
with the official chapter list in **[docs/CHAPTERS.md](docs/CHAPTERS.md)**.

### 6.0c Text quality — what the PDFs did to the text

Some source PDFs are two-column scans with a watermark printed over the questions. Their text layer
comes out with the exam banner baked in (`JEEMain 2024 (Online) 4th April Evening Shift`), with
watermark fragments dropped between words (`passes over ae i a light pulley`, `the paeiae horizontal
level`) and with punctuation wrecked (`distance__-s cm`). A reader cannot repair that by looking
harder: the words were never in the extraction.

So the text is checked, twice, and the same rules are used both times (`lib/text-quality.ts`, with the
dictionary in `lib/data/words.txt`):

- **At publish** — the bulk importer refuses a row and names what it found
  (`Statement looks corrupted (words that are not English (paeiae) · OCR noise (eee))`). Nothing that
  fails this can enter the bank.
- **At draw** — the pool a paper or mock is built from is assembled server-side (`/api/questions/pool`)
  and excludes every statement that fails, so an already-imported damaged question cannot reach a
  student either. The mock setup shows the reduced availability honestly instead of promising questions
  it cannot deliver.

The checks are exact where they can be — an exam banner is a banner, `==` is not physics, `eee` is not
a word, `___` is a legitimate answer blank — and conservative where they cannot: only lower-case
non-words count, because a capitalised token is a name or unit (`Joule`, `Bohr`) far more often than
dust. Wrongly hiding a good question would be worse than showing a doubtful one, so a single dodgy word
is enough to block, and the Admin Panel lists every blocked question with the exact reason so it can be
fixed rather than guessed at.

**Admin Panel → Text quality** shows the bank as the generator sees it: readable, blocked, which
chapters the damage is concentrated in, and the offending statements with the banner stripped (the
usual repair) next to the original. Editing a statement in the bank removes it from the list as soon as
it passes.

### 6.1 AI worked solutions (student side)

Questions are never AI-written; **solutions may be**. A student sees the step-by-step solution only after
answers are revealed (post-submission report), and only when they expand it — nothing is generated up front.

Flow behind `POST /api/solutions` (bearer JWT, ≤ 3 ids per call):

1. **Cached first.** If the question already carries a written AI solution, it is returned instantly and
   no model is called. The second student pays nothing.
2. **Write.** The model returns `{solution_latex, final_answer}`, with a strict prompt: KaTeX only
   (`$…$` / `$$…$$`, `\frac`, `\sqrt`, `\begin{aligned}`), no Markdown, no `\ce`, no `\tag`.
3. **Format gate.** A structural check rejects code fences, `align`, `\ce`, `\tag`, Markdown headings/bold
   and unbalanced `$`. One repair pass is attempted; its output is accepted only if it renders *and* keeps
   every digit. A solution that still would not render is withheld — a broken formula is never shown.
4. **Prove it against the key.** `final_answer` must equal `questions.correct_answer`: exact/letter match,
   `answerMatches`, then a 1 % numeric tolerance. Only if all that fails does a second model judge whether
   the two written forms are equivalent (`0.5` vs `1/2`, `2√3` vs `3.464`).
5. **One corrective retry.** If it still disagrees, the model is told exactly what the printed key says and
   redoes the working. If it *still* disagrees, the solution is **withheld** (`unavailable`) and the student
   sees the official answer with a calm note — never a wrong worked solution.
6. **Store.** The verified text is written once through `store_solution_draft` (server secret, status
   `ai_unverified`) and handed to the student; every later reader gets that same text back. If storage is
   unavailable the text still travels with an HMAC signature so a "Correct" click can store it later.

#### Saving and student confirmation

A verified solution is **stored as soon as it is written** (`store_solution_draft`, status
`ai_unverified`). Closing the panel and opening it again therefore shows exactly the same working — the
model is never asked twice for the same question. Within a page the panel also caches what it fetched, so
reopening a solution is instant even when the question object on screen predates the write, and the
loading line says *“Opening the worked solution…”* rather than claiming to be writing one. Only after
five seconds — far longer than a stored read — does it admit that a new solution is being written. Only "not correct" votes outnumbering "correct" votes
takes a solution away, so a question nobody has judged stays saved.

Under every solution the student gets **Correct** and **Not correct**, and both answers are thanked.

| What the student does | What happens |
| --- | --- |
| **Correct** | One correct vote; a `ai_unverified` draft is promoted to `ai_confirmed` and the panel thanks the student. |
| **Not correct** | One wrong vote. The solution is deleted — with every vote — only once *not correct* outnumbers *correct*, so a lone objection never erases the work; the next reader then gets a fresh generation. |
| **Nothing** | The solution stays stored and unjudged (`ai_unverified`); the next reader is served it without another model call. |
| **Anything, a second time** | Refused (`already_voted`). One student has one verdict per solution, so the buttons disappear after the first tap. |

The Admin Panel carries a **solution storage** card: it replays a stored solution through
`store_solution_draft`, so the database itself says whether the server's `SOLUTION_TOKEN_SECRET` is the
token it accepts (`verified`) or not (`token_mismatch` — the one misconfiguration that would make every
reopened solution regenerate). Counts of official, student-confirmed and awaiting-vote solutions sit
next to it.

Every write still goes through a `SECURITY DEFINER` function; `store_solution_draft` needs the server
secret (so a browser cannot plant a solution), and neither function can overwrite an official solution.

On the client, a student never sees a provider error or "AI busy": retries happen silently behind a small
queue (two requests at a time), and the worst case is a quiet "open this again in a moment". KaTeX is rendered
with a hard fallback — an unrenderable formula shows its source text instead of a red parser message — and
image syntax is stripped, so a solution can never show a broken picture.

| `solution_status` | Meaning |
| --- | --- |
| `official` | printed in the source and transcribed verbatim |
| `ai_confirmed` | AI-written, proven against the printed key, confirmed by a student — the only AI text the app stores |
| `ai_verified` | AI-written, proven against the printed key (in-flight only; not stored) |
| `ai_unverified` | AI-written, not proven (withheld from students) |
| `ai_mismatch` | AI-written, final answer differs from the key (never shown) |
| `none` | no solution stored yet — the student's click generates one |

### Bulk import shape

```json
[
  {
    "year": 2023, "session": "Session 1", "exam_date": "25 Jan 2023", "shift": "Shift 1",
    "subject": "Physics", "chapter": "Units & Measurements",
    "type": "MCQ", "difficulty": "Moderate",
    "statement_latex": "A ball is thrown ... $u = 20\\,\\mathrm{m/s}$",
    "options_json": { "A": "$10$ m", "B": "$15$ m", "C": "$20$ m", "D": "$25$ m" },
    "correct_answer": "C",
    "solution_latex": "Using $R = \\frac{u^2 \\sin 2\\theta}{g}$ ...",
    "concept": "Projectile range", "concept_cluster": "Projectile motion",
    "diagram_urls": [], "diagram_status": "none",
    "source_ref": "JEE Main 2023 Session 1 · Shift 1 · p.4"
  }
]
```

---

## 7. Database

Migrations (all applied to the project above):
`0001_init.sql` (schema, RLS, views, storage), `0002_admin_allowlist_and_display_name.sql` (email-based admins, display names), `0003_profile_insert_hardening.sql`, `0004_solution_status.sql`, `0005_solution_votes.sql` (student votes on AI solutions, tally and automatic removal), `0006_solution_drafts.sql` (verified drafts stored on write, one vote per student), `0007_profiles_email.sql`, `0008_chapter_year_counts.sql` (year filter), `0009_feedback.sql` (feedback and issue reports, plus admin triage).

### Tables

| Table | Purpose | RLS |
| --- | --- | --- |
| `user_profiles` | profile, `is_admin`, `selected_chapters`, `marking_pattern` | users read/update own row; `is_admin` is read-only for non-admins (trigger); auto-created on signup (trigger on `auth.users`); admins read/update all |
| `questions` | the PYQ bank | **public SELECT** (anon + authenticated); INSERT/UPDATE/DELETE only when `public.is_admin()` |
| `active_mocks` | in-progress CBT autosave | own row only |
| `mock_attempts` | completed attempts | own rows only |
| `generated_papers` | saved papers (question IDs) | own rows only |
| `feedback` | improvement ideas, bugs, question issues sent by anyone | **public INSERT** (guests allowed; `user_id` must be your own or null); own rows readable when signed in; admins read/update all |

Views (security invoker): `chapter_question_counts`, `concept_cluster_counts`.

`public.is_admin(uid)` is a `SECURITY DEFINER` helper so admin policies don't recurse; `tg_guard_profile_admin()` blocks privilege escalation, so no account can raise its own `is_admin` flag. Admin rights are granted by hand in the SQL editor (migration `0013` removed the old `claim_admin()` bootstrap function).

### Storage

Bucket `question-diagrams`: public read, 5 MB limit, `image/webp|png|jpeg`; insert/update/delete only for admins (`public.is_admin()`).

---

## 8. Product features

### Student

- **Dashboard** — selected vs. available chapters, subject completion bars, eligible PYQ count, Sunday mock readiness, weekly score progression, strongest/weakest chapters, recent papers and attempts, resume-in-progress banner.
- **Syllabus & Chapters** — all **chapter-level splits of the NTA syllabus** (30 Physics, 23 Chemistry, 27 Mathematics) with live per-chapter counts. Chapters with **0 questions are marked “Not Uploaded Yet” and disabled**; they unlock automatically when the admin publishes. Per-chapter toggles, per-subject select all/none, global select/deselect-all-available, marking-scheme switch.
- **Paper Generator** — 4 modes (Revision / Practice / Challenge / Weak Chapter), Combined PCM or single subject, 5–100 questions with eligible count shown live, **a year picker** (every exam year the chosen chapters hold, with its question count — switch off any year you want kept unused, presets for *All years* / *2019+* / *Last 5* / *Last 3*), and three exports:
  1. Question Paper
  2. Answer Key
  3. Detailed Solutions
  (A4 through the browser's **Save as PDF** destination — real text, KaTeX rendered by the browser itself, original diagrams, questions never split across pages, and a per-question rule plus metadata band that separate the questions visually.)
  The paper is laid out as **Section A Physics · Section B Chemistry · Section C Mathematics**, each with its own colour, letter badge and question range (numbering runs straight through, so the key and the solutions line up). A jump bar skips between sections; the three PDFs carry the same section bands.
- **Sunday Full-Length Mock** — 75 Q / 300 marks / 3 h (25 per subject: 20 MCQ + 5 Numerical), the **same year picker** so a mock can be built from, say, 2019 onwards, 5-colour NTA palette (Not Visited / Not Answered / Answered / Marked / Answered & Marked), subject tabs, 3-hour countdown with auto-submit, submit confirmation, autosave (and resume on any device when signed in), marking toggle: `2025–2026` (+4/−1 both) vs `Pre-2025` (+4/−1 MCQ, +4/0 Numerical).
  - **Shortage policy**: if the selected chapters can't supply 20 MCQ + 5 Numerical per subject, the app shows the exact subject-wise shortage and refuses to substitute unselected chapters or generated questions. A partial CBT is available only through an explicit **“Launch Partial Syllabus CBT”** confirmation; marks are recalculated and the attempt is labelled *partial*.
  - **The real paper of a date** — pick a date and shift from **JEE Main 2025 and 2026 (January and April sessions)**; nothing older is ever drawn. `exam_date` in the bank is written eight ways for the same day (`2025-04-08`, `2 Apr`, `8 Apr 2025`, `02 Apr 2025`, `8th April 2025`, …) and shifts three ways (`Morning` / `Morning Shift` / `Shift 1`), so `lib/exam-paper.ts` parses both before anything is counted — a date is never a string match. **Questions are never mixed across dates:** a date can be sat once the bank holds at least **25** of its questions (with NTA's 2 min 24 s/question pacing), and the **full 75-question replica** unlocks only once all 75 questions of that shift are in the bank. Completed 75-question replicas are listed first **by date and shift** (newest date first, Morning before Evening), followed by incomplete dates ranked by **most questions first**. As of this build there are **38 such papers** (both shifts per date, both sessions of both years), the fullest holding **45 of 75**, none complete — so dates with 25–45 questions run strictly on their own real questions until shifts reach all 75.
- **Activity** — one list of everything you made: every generated paper and every mock attempt, newest first, filterable by kind, each row openable or deletable. This is where the dashboard's *See all* goes; deleting from the dashboard's recent list does the same thing without a detour.
- **Performance** — post-mock report (total/subject scores, accuracy, correct/incorrect/unattempted, time), Chart.js progression & accuracy graphs, filterable question-by-question review with worked solutions.
  - **Attempts are compared, never merged.** Every mock is its own exam: the chapter table has one column per mock with *correct / attempted* inside that mock only, plus a ▲/▼ trend against the previous mock that asked the same chapter; the subject panel compares the latest mock with the one before it; “weakest chapter” and “accuracy” describe your latest mock, not a blend of all of them. History is kept in full — it is just never added together.
  - **Deleting a paper** — *Delete* on any generated paper removes the saved paper (the questions stay in the bank).
  - **Deleting an attempt** — the trash button in attempt history, or *Delete* on the report itself, removes that one attempt (score, chapter figures, question review) after a confirmation. Cloud rows are limited to your own by RLS and an explicit `user_id` filter; guest attempts are removed from this browser.
- **Feedback & issue reports** (`/feedback`, also in the sidebar) — four kinds (improvement idea, bug, question/answer issue, anything else), a message, and the page you were on. Available **without an account**, because the person who notices a broken question is usually mid-paper and not signed in. Signed-in senders see each report's status below the form; guest reports are send-only and the page says so.
- **Coverage & Frequency** — 2002–2026 year × session matrix, per-chapter availability for every chapter, and evidence-backed recurring concept clusters (with the exact years they appeared).

### Credits (`/credits`)

A public page naming **Yash** as creator, architect & lead developer (product vision, full-stack code, UI/UX,
database & RLS, Google OAuth & cloud sync, deployment, 2002–2026 PYQ curation, NTA CBT & real-date mock engines,
A4 PDF pipeline, AI orchestration, and admin tools) and **AI Agent** as co-creator, plus the third parties that do
real work inside the app (**Google Gemini**, **Groq**, and **OpenRouter** for the AI worked solutions, and
**Examside** for a few diagrams that were missing from the source PDFs — educational, non-commercial, fair use, with
attribution and removal on request) and the open-source stack & infrastructure powering it.
It is linked from the landing footer and the app sidebar.

### Admin

**Feedback inbox** at the top of the panel: every report anyone sent, newest first, with the report kind, message, page, sender (or *Guest*), and five triage states — *New*, *On it*, *Done*, *Unresolved*, *Not required* — changed with one tap. **Open** is the default filter, so the first thing the owner sees is what still needs them; each state has its own count.

**Text quality audit** of the whole bank (readable vs blocked, per chapter, with the reason for every blocked statement and the banner-stripped version alongside it), bulk JSON import with per-row validation — including a **refusal to publish text the PDF damaged** — manual add/edit/delete, dedupe-by-ID publishing, diagram upload to Supabase Storage, question-bank search/filter/pagination, and **inline difficulty retagging** (Easy / Moderate / Hard) per row.

---

## 9. Authenticity policy

- The platform **never generates fake PYQs** and never publishes a question that is not in an official paper.
- The platform **never redraws a missing diagram**. If the original figure can't be recovered, the question is flagged `missing_original` and the UI shows “Diagram missing”.
- Answers are only taken from what the PDF prints. If the answer key is absent, publishing is blocked until the admin fills the official answer from the paper.
- **Solutions may be AI-written, answers may not.** A student-facing AI solution is shown only after its final answer matches the printed key (deterministic check, then an equivalence judge). Anything that disagrees, or that would not render as clean KaTeX, is withheld — the student sees the official answer and a short note instead. Nothing is silently passed off as official.
- The question bank starts empty on purpose — empty-state screens explain what to do next.

---

## 10. Project structure

```
app/
  (app)/                     authenticated + guest workspace (sidebar shell)
    dashboard/  chapters/  generate/  paper/[id]/
    mock/  mock/run/  mock/report/[id]/  performance/  analytics/  admin/
  api/admin/publish/         validated upsert, dedupe by ID (Bulk JSON + manual)
  api/solutions/             on-demand AI solution, answer-key verified, then stored as a draft
  api/solutions/vote/        student verdict: confirms a draft, or removes a rejected one (one vote per student)
  auth/callback/             browser-side PKCE / OTP completion
  login/  page.tsx (landing)  layout.tsx  globals.css
components/
  app-shell, charts, math-text, question-card, theme-provider, ui, icons
  admin/ manage-questions, question-form
  ai-solution (student-side "write it on demand" block)
  pdf/ pdf-docs (A4 documents), ../lib/pdf/export.ts (pagination → PDF)
lib/
  types, syllabus (chapter-level), generator, scoring, mock, data, store,
  use-chapters, auth-context, supabase/{client,server}, pdf/export, api-client
supabase/migrations/0001_init.sql
middleware.ts
```

---

## 11. Deployment

**Live:** https://fuxjee.vercel.app — Vercel project `fuxjee` (team `yash4941692-9255's projects`), region `iad1`, production target.

1. Push this repo, import it into Vercel (or any Node 20+ host).
2. Set env vars: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GEMINI_API_KEY`, `SOLUTION_TOKEN_SECRET` (must equal `public.app_config.solution_token`); `GEMINI_MODEL` and the other `${ID}_MODEL` vars are optional pins and replace nothing.
3. Add your production URL to Supabase → Authentication → URL Configuration (site URL + redirect allow list).
4. Enable the Google provider (§4) and grant admin (§5).

### Releasing new code

The Vercel project is connected to GitHub, so deployments follow the branches:

- a push to a working branch builds a **preview** deployment (never the live site);
- a merge into **`main`** builds and **promotes** a production deployment automatically — that is how
  `fuxjee.vercel.app` gets updated (verified: the merge of PR #2 deployed itself);
- to ship a branch build without merging, promote that READY deployment to `production` explicitly.

Run `npm test` before pushing, and check the deployed build once it is READY.

Changing an environment variable also needs a redeploy before serverless functions see the new value.

### Environment note

The browser talks to Supabase directly (RLS-protected), so students/admins work behind any proxy. AI worked solutions additionally need the *server* to reach `*.supabase.co` and `generativelanguage.googleapis.com`; if outbound traffic is blocked the student just sees the official answer and a quiet retry note, and the rest of the app keeps working. Without `SOLUTION_TOKEN_SECRET` solutions still render but are not kept between visits and a "Correct" click cannot store them (the server cannot
sign the text, so it refuses to save it and thanks the student anyway).

---

## 12. Scripts

```bash
npm run dev        # dev server on 0.0.0.0:3000
npm run build      # production build (type-checked)
npm start          # production server
npm run typecheck  # tsc --noEmit
npm test           # typecheck + engine tests + render tests
```

### Tests that guard what a student sees

| Command | What it proves |
| --- | --- |
| `npm run test:engine` | The markup transforms and the engine helpers: chapter-name tolerance, unicode maths, superscripts, backticked LaTeX, undelimited `\begin{aligned}` blocks, difficulty handling. Pure string checks, no DOM. |
| `npm run test:render` | The same text pushed through the real `MathText` component and inspected as HTML: no KaTeX parse error, no raw `\begin{`, no stray backtick / asterisk / `$`, no broken image, emphasis and italics kept — **and maths actually typeset** (`class="katex"`, never the raw-TeX fallback). Also renders every one of the 56 LaTeX commands that appear in the question bank. `tsconfig.render.json` exists only to give this script the `react-jsx` transform the app gets from Next. |

> **Macro rule:** `KATEX_MACROS` in `components/math-text.tsx` may only alias commands KaTeX does not already have, and never to themselves. `"\\vec": "\\vec"` costs nothing at build time and silently breaks every vector formula in the bank — KaTeX throws *"too many expansions"* and `MathText` falls back to showing the raw TeX.

Anything a regression here would show as literal LaTeX on screen is worth a case in these two files.
