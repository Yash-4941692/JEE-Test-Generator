# JEE Main PYQ Paper Generator & Smart Mock Test Platform

A production full-stack platform for **JEE Main Paper 1 (Physics · Chemistry · Mathematics)** built with Next.js App Router, TypeScript, Tailwind CSS, Supabase (Postgres + Auth + Storage) and Google Gemini for PDF extraction.

Students select chapters from the official 54-unit NTA syllabus, generate targeted papers from **authentic previous-year questions**, attempt a full NTA-pattern CBT every Sunday, and analyse chapter-wise performance and PYQ frequency. Admins turn chapter PDFs into verified, diagram-complete question records — with no AI-fabricated questions ever.

---

## 1. Live status of this build

| Piece | State |
| --- | --- |
| Supabase project | `vrjelxrbuvynpbcjwmcn` (`JEE-Main-Paper-Generator`, ap-south-1) |
| Schema, RLS, views, storage bucket | **Applied** — see `supabase/migrations/0001_init.sql` |
| Next.js app | Complete, `npm run build` passes |
| Gemini extraction | Code complete — requires `GEMINI_API_KEY` + outbound network from the server |
| Google OAuth | Code complete — provider must be enabled in your Supabase project (see §4) |
| Question bank | **Empty by design** (see §9 Authenticity policy) |
| Live site | **https://jeepyq-omega.vercel.app** (Vercel project `jeepyq`, hobby plan) |

> The app never seeds invented questions. Every PYQ in the bank must come from an official paper via the Admin Panel.

---

## 2. Tech stack

- **Next.js 15 (App Router)** + **TypeScript** + **Tailwind CSS** (responsive, dark/light theme)
- **KaTeX** for all mathematics, physics and chemistry typesetting (`components/math-text.tsx`)
- **Chart.js / react-chartjs-2** for progression, accuracy and subject charts
- **PDF.js** for client-side PDF page rendering, diagram cropping and the "Clean faint watermark" filter
- **html2canvas + jsPDF** for the three print-ready A4 PDF exports with page numbers and no mid-question page breaks
- **Supabase**: PostgreSQL with Row-Level Security, Auth (Google + email magic link), Storage bucket `question-diagrams`
- **Gemini API** (`@google/genai`, server-side only) for PDF → strict JSON extraction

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
GEMINI_MODEL=gemini-3.5-flash      # optional; auto-falls back if your key cannot use it
```

Production build:

```bash
npm run build && npm start
```

`GEMINI_API_KEY` is read **exclusively** inside `/api/admin/extract-pdf` (Node runtime). It is never bundled into client JS.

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
   - `https://jeepyq-omega.vercel.app/**` (production site, already added; site URL is set to it)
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
question/storage writes from everyone else. The `/admin` page still offers a one-time
**“Claim admin access”** fallback (`claim_admin()` RPC) for a brand-new project with zero admins.

### Display name

`user_profiles.display_name` is what the UI calls you. The app falls back to the Google
`full_name`, then to a tidied email local part (`yash4941692@…` → `Yash`). Users can change it
any time from the account menu (**Edit my name**).

---

## 6. Admin Panel → how questions get published

### Upload modes

The common case — a chapter compilation that spans **many years** — needs no year at all:

| Mode | You pick | Gemini decides per question |
| --- | --- | --- |
| **Chapter PDF (default)** | Subject + official chapter | year, session, exam date, shift |
| *Advanced:* “PDF covers many chapters” | Subject (or auto-detect) | those **plus** the official chapter of each question |

`review_flags` mark anything the model had to guess (no printed year, chapter it could not map, missing
answer, diagram to crop). Publishing is blocked until every question has a valid official chapter and an
answer from the printed key. `source_ref` keeps `year · date · shift · page · file` for admin/analytics only —
the question paper and the printed PDFs **never** show the year, session, date or shift.

### Steps

1. **Upload & Extract** tab → choose a mode → select the PDF (≤ 20 MB) → **Extract questions**.
   The server posts the PDF to Gemini with a strict JSON schema. The model is instructed to:
   - transcribe statements **verbatim**, never invent or paraphrase;
   - strip coaching logos, tiled background text, headers/footers, QR codes and page numbers;
   - emit LaTeX for all mathematics/chemistry (KaTeX-compatible, `$…$` / `$$…$$`);
   - use only printed official answers (blank when absent — nothing is guessed);
   - flag `requires_diagram` and report the source page number.
   **If nothing comes back** the server has already retried automatically with a deliberately loose
   schema (statements only). The admin UI then shows an **Extraction report** with the model, one line per
   pass, `finishReason`, input/output/thinking token counts, the approximate page count and whether the PDF
   has a text layer. Two escape hatches live there:
   - **Pages (optional)** — put `1-15` (or `16-30`, …) to extract the PDF in slices. This is the fix for
     `finishReason MAX_TOKENS`, for very dense layouts and for chapter files big enough that one pass cannot
     hold every question. Drafts from each slice are appended to the review list and de-duplicated by id.
   - a scanned PDF (no text layer) is still read by Gemini's vision, but OCR'ing it first is more reliable.
2. **AI solutions (optional but recommended)** → **AI solutions (n)** in the review header, or **AI write &
   verify** per question. See §6.1.
3. **Diagram cropper** (PDF.js) renders the PDF beside the extracted list. Click **Crop** on a question, drag a
   box on the original figure, optionally enable **Clean faint watermark**, then **Crop & attach**. The crop is
   compressed to **WebP**, uploaded to `question-diagrams`, and attached with `diagram_status: "attached"`.
4. **Review** each extracted question inline (statement, options, answer, solution, chapter, difficulty,
   concept/cluster, year/session/shift).
5. **Publish to database** → `POST /api/admin/publish` (JWT-verified + `is_admin`), de-duplicated by question
   ID, with validation (official chapter, answer required, year 2002–2100).
6. **Manage Questions** tab: search/paginate, edit, delete, add manually, or **Bulk JSON import**.

Missing figures are flagged `missing_original` and are **never** replaced with AI-drawn illustrations.

### 6.0 The pipeline (four model passes, each with a backup)

One question never depends on a single model call:

| Stage | Endpoint | What it does | If it comes back empty |
| --- | --- | --- | --- |
| 1. Slice scanner | `/api/admin/extract-pdf` | a PDF over 10 pages is **physically split** (`pdf-lib`) into 10-page extracts; up to 10 run **4 at a time**, each sending only its own extract (~0.5 MB instead of the whole file) | that window is re-tried with the loose "transcribe whatever you can see" prompt, then once more on its own in a second round |
| 2. Whole-file sweep | same route | run only when every window came back empty | — |
| 2b. Answer-key reader | same route | runs **in parallel with the windows** over the whole PDF and returns `{question number → printed answer}`, which the server maps onto the drafts | unmatched questions stay blank and flagged |
| 3. Formatter | `/api/admin/polish` | repairs LaTeX, spacing, OCR artefacts and leftover page chrome in batches of 12 | a rewrite is **discarded** unless every digit of the question survives |
| 4. Solutions + verifier | `/api/admin/solutions` | writes solutions, then checks each final answer against the printed key (§6.1) | `ai_unverified` instead of a silent pass |

Sending the *whole* file to every window was a real bug: each call carried ~64 page-images, so four
concurrent windows blew through the model's tokens-per-minute budget and came back empty (five of seven
in one run). Slicing makes each window a genuinely small request and lets failures be retried one at a time.

Why slicing matters: a 64-page chapter PDF holds ~280 questions. One response cannot carry them, and a
model asked for everything at once quietly returns a handful. Ten-page windows keep each answer inside the
output budget, and because every window is independent, a bad window costs 10 pages instead of the whole file.

The answer key is the one thing a per-page window can never see (it lives on the last pages), so a
dedicated agent reads it on its own and the server matches it by the question number printed in the PDF.
A slice answer that disagrees with the printed key is replaced by the key and reported, never the other
way round.

The **Extraction report** under the review list shows every pass: model, page range, `finishReason`,
input/output/thinking tokens, plus the PDF's page count and whether it has a text layer. Page ranges that
returned nothing are named in the warnings, so you can retry exactly those with the **Pages** box.

> Printed-from-browser PDFs (Skia/PDF, Chrome print) have a text layer with **holes where the maths sits** —
> formulas and options are drawn as images. That is why the extractor is told to read the page visually and
> rebuild each symbol in LaTeX rather than trusting the selectable text.

### 6.0b Bulk JSON import

If questions are produced anywhere else (another model, a script, a spreadsheet), skip extraction and
paste them into **Manage Questions → Bulk JSON import**. The full contract — exact `type` values,
required fields, chapter names and error messages — is in **[docs/BULK-JSON.md](docs/BULK-JSON.md)**,
with the official chapter list in **[docs/CHAPTERS.md](docs/CHAPTERS.md)**.

### 6.1 AI solutions + answer-key verification

Solutions may be AI-written — questions never are. `POST /api/admin/solutions` (batches of 10):

1. the model writes a step-by-step KaTeX solution and returns a **machine-comparable `final_answer`**
   (option letter for MCQ, bare number for numerical);
2. the server first compares that answer to the **printed answer key** deterministically (letter match,
   numeric tolerance 1 %, fraction parsing);
3. only when that fails does a second, stricter model call judge whether the two forms are mathematically
   equivalent (`0.5` vs `1/2`, `2√3` vs `3.464`);
4. every solution is stored with `solution_status`:

| `solution_status` | Meaning | UI badge |
| --- | --- | --- |
| `official` | transcribed from the PDF's own solution | green |
| `ai_verified` | AI-written, agrees with the printed key | green |
| `ai_unverified` | AI-written, comparison inconclusive → check by hand | amber |
| `ai_mismatch` | AI-written, final answer differs from the key | red, warned before publishing |
| `none` | no solution stored | — |

The solutions PDF labels AI-written solutions and adds a note that they were cross-checked against the key.
A mismatch is never hidden and never auto-published as if it were official.

### Bulk import shape

```json
[
  {
    "year": 2023, "session": "Session 1", "exam_date": "25 Jan 2023", "shift": "Shift 1",
    "subject": "Physics", "chapter": "Kinematics",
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
`0001_init.sql` (schema, RLS, views, storage), `0002_admin_allowlist_and_display_name.sql` (email-based admins, display names), `0003_profile_insert_hardening.sql`, `0004_solution_status.sql`.

### Tables

| Table | Purpose | RLS |
| --- | --- | --- |
| `user_profiles` | profile, `is_admin`, `selected_chapters`, `marking_pattern` | users read/update own row; `is_admin` is read-only for non-admins (trigger); auto-created on signup (trigger on `auth.users`); admins read/update all |
| `questions` | the PYQ bank | **public SELECT** (anon + authenticated); INSERT/UPDATE/DELETE only when `public.is_admin()` |
| `active_mocks` | in-progress CBT autosave | own row only |
| `mock_attempts` | completed attempts | own rows only |
| `generated_papers` | saved papers (question IDs) | own rows only |

Views (security invoker): `chapter_question_counts`, `concept_cluster_counts`.

`public.is_admin(uid)` is a `SECURITY DEFINER` helper so admin policies don't recurse; `tg_guard_profile_admin()` blocks privilege escalation; `claim_admin()` bootstraps the first administrator.

### Storage

Bucket `question-diagrams`: public read, 5 MB limit, `image/webp|png|jpeg`; insert/update/delete only for admins (`public.is_admin()`).

---

## 8. Product features

### Student

- **Dashboard** — selected vs. available chapters, subject completion bars, eligible PYQ count, Sunday mock readiness, weekly score progression, strongest/weakest chapters, recent papers and attempts, resume-in-progress banner.
- **Syllabus & Chapters** — all **54 official NTA units** (20 Physics, 20 Chemistry, 14 Mathematics) with live per-chapter counts. Chapters with **0 questions are marked “Not Uploaded Yet” and disabled**; they unlock automatically when the admin publishes. Per-chapter toggles, per-subject select all/none, global select/deselect-all-available, marking-scheme switch.
- **Paper Generator** — 4 modes (Revision / Practice / Challenge / Weak Chapter), Combined PCM or single subject, 5–100 questions with eligible count shown live, year/session/shift badge on every question, and three exports:
  1. Question Paper PDF
  2. Answer Key PDF
  3. Detailed Solutions PDF
  (A4, KaTeX, original diagrams, page numbers, questions never split across pages.)
- **Sunday Full-Length Mock** — 75 Q / 300 marks / 3 h (25 per subject: 20 MCQ + 5 Numerical), 5-colour NTA palette (Not Visited / Not Answered / Answered / Marked / Answered & Marked), subject tabs, 3-hour countdown with auto-submit, submit confirmation, autosave (and resume on any device when signed in), marking toggle: `2025–2026` (+4/−1 both) vs `Pre-2025` (+4/−1 MCQ, +4/0 Numerical).
  - **Shortage policy**: if the selected chapters can't supply 20 MCQ + 5 Numerical per subject, the app shows the exact subject-wise shortage and refuses to substitute unselected chapters or generated questions. A partial CBT is available only through an explicit **“Launch Partial Syllabus CBT”** confirmation; marks are recalculated and the attempt is labelled *partial*.
- **Performance** — post-mock report (total/subject scores, accuracy, correct/incorrect/unattempted, time), chapter accuracy table weakest-first, Chart.js progression & accuracy graphs, filterable question-by-question review with worked solutions.
- **Coverage & Frequency** — 2002–2026 year × session matrix, per-chapter availability for all 54 units, and evidence-backed recurring concept clusters (with the exact years they appeared).

### Admin

PDF upload + Gemini extraction, PDF.js cropper with watermark cleaner, WebP upload to Supabase Storage, inline review/edit, dedupe-by-ID publishing, manual CRUD and bulk JSON import.

---

## 9. Authenticity policy

- The platform **never generates fake PYQs** and never publishes a question that is not in an official paper.
- The platform **never redraws a missing diagram**. If the original figure can't be recovered, the question is flagged `missing_original` and the UI shows “Diagram missing”.
- Answers are only taken from what the PDF prints. If the answer key is absent, publishing is blocked until the admin fills the official answer from the paper.
- **Solutions may be AI-written, answers may not.** An AI solution is only labelled `ai_verified` after its final answer matches the printed key (deterministic check + equivalence judge); otherwise it is `ai_unverified` or `ai_mismatch`, surfaced to the admin and flagged in the UI. Solutions PDFs label AI-written solutions. Nothing is silently passed off as official.
- The question bank starts empty on purpose — empty-state screens explain what to do next.

---

## 10. Project structure

```
app/
  (app)/                     authenticated + guest workspace (sidebar shell)
    dashboard/  chapters/  generate/  paper/[id]/
    mock/  mock/run/  mock/report/[id]/  performance/  analytics/  admin/
  api/admin/extract-pdf/     Gemini extraction (JWT + is_admin verified)
  api/admin/publish/         validated upsert, dedupe by ID
  api/admin/health/          config/model probe
  auth/callback/             browser-side PKCE / OTP completion
  login/  page.tsx (landing)  layout.tsx  globals.css
components/
  app-shell, charts, math-text, question-card, theme-provider, ui, icons
  admin/ pdf-canvas (PDF.js + crop + watermark filter), extract-workspace,
         manage-questions, question-form
  pdf/ pdf-docs (A4 documents), ../lib/pdf/export.ts (pagination → PDF)
lib/
  types, syllabus (54 units), generator, scoring, mock, data, store,
  use-chapters, auth-context, supabase/{client,server}, pdf/export, api-client
supabase/migrations/0001_init.sql
middleware.ts
```

---

## 11. Deployment

**Live:** https://jeepyq-omega.vercel.app — Vercel project `jeepyq` (team `yash4941692-9255's projects`), region `iad1`, production target.

1. Push this repo, import it into Vercel (or any Node 20+ host).
2. Set env vars: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GEMINI_API_KEY`, optional `GEMINI_MODEL`.
3. Add your production URL to Supabase → Authentication → URL Configuration (site URL + redirect allow list).
4. Enable the Google provider (§4) and grant admin (§5).

### Releasing new code

Automatic Git deployments are switched **off** on this project (pushes do not build). After pushing a change:

- Vercel → project `jeepyq` → **Deployments** → latest deployment → `⋯` → **Redeploy**, or
- build a new deployment from the `arena/ce05445b-jee-test-generator` branch with target `production`.

Changing an environment variable also needs a redeploy before serverless functions see the new value.

### Environment note

The browser talks to Supabase directly (RLS-protected), so students/admins work behind any proxy. **PDF extraction** additionally needs the *server* to reach `*.supabase.co` and `generativelanguage.googleapis.com`. If a hosting/sandbox environment blocks outbound traffic, extraction returns a clear error and the rest of the admin panel (browser-side publish, manual entry, bulk import) keeps working.

---

## 12. Scripts

```bash
npm run dev        # dev server on 0.0.0.0:3000
npm run build      # production build (type-checked)
npm start          # production server
npm run typecheck  # tsc --noEmit
```
