# 🚀 Go-live sheet — Fux your JEE (`fuxjee`)

**Live site: https://fuxjee.vercel.app**

| Thing | Value |
| --- | --- |
| Vercel project | `fuxjee` (served at `fuxjee.vercel.app`, team *yash4941692-9255's projects*, hobby, region `iad1`) |
| Project ID | `prj_wtO9wdKlO2fZdIFD1y5KwgQiz49t` |
| Production deployment | The newest `main` deployment — Vercel → `fuxjee` → **Deployments**, the entry marked **Current** (auto-promoted on every merge into `main`). |
| Supabase project | `vrjelxrbuvynpbcjwmcn` (`JEE-Main-Paper-Generator`, ap-south-1) |
| GitHub repo | `Yash-4941692/JEE-Test-Generator` |

> The production domain is **`fuxjee.vercel.app`**, and it is the only one. The old `jeepyqs.vercel.app`
> has been removed from the project and no longer resolves — nothing links to it any more, and Supabase's
> site URL and redirect allow list were moved with it, so there is no half-retired domain left to confuse
> a sign-in.

Already done for you: project created, env vars (`NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GEMINI_MODEL`, empty `GEMINI_API_KEY` slot), production deploy,
Supabase site URL should be `https://fuxjee.vercel.app` and the redirect allow list should contain
`https://fuxjee.vercel.app/**` (kept in sync with every domain change; the old domain is kept in the
list too so an in-flight login is never stranded).

---

## Your steps (in order)

### 1. Open the site
https://fuxjee.vercel.app — try **Continue as guest** first; everything except cloud sync works
with no account.

If a Vercel login wall appears instead of the app:
Vercel → project `fuxjee` → **Settings → Deployment Protection → Vercel Authentication → Disabled → Save**.
(Do this anyway if you want to share the link with friends.)

### 2. Paste your Gemini key (needed for PDF → question extraction)
1. Get a free key: https://aistudio.google.com/apikey → *Create API key*.
2. Vercel → `fuxjee` → **Settings → Environment Variables** → `GEMINI_API_KEY` → **Edit** → paste → **Save**.
3. Vercel → **Deployments** → newest deployment → `⋯` → **Redeploy** (env changes only apply to a new deployment).

### 3. Turn on "Sign in with Google"
1. https://console.cloud.google.com → **New project** (name: `JEE PYQ Platform`).
2. **APIs & Services → OAuth consent screen** → *External* → app name, your email, developer email → Save.
   While the app is in *Testing*, add your Gmail under **Test users**.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**
   - Authorised redirect URI (**must match exactly**):
     `https://vrjelxrbuvynpbcjwmcn.supabase.co/auth/v1/callback`
   - Leave *Authorised JavaScript origins* empty. This app never talks to Google from the browser —
     Supabase runs the whole flow on its own domain — so the redirect URI above is the only field
     that matters, and changing the site's domain does not change it.
   - Create → copy **Client ID** and **Client secret**.
4. Supabase → project `JEE-Main-Paper-Generator` → **Authentication → Sign In / Providers → Google**
   → toggle **Enable**, paste Client ID + Secret → **Save**.

Email magic links also exist on the login page, but Supabase's built-in mailer is rate-limited
(a few mails per hour) until you add your own SMTP under *Authentication → Emails*.

### 4. Admin — already done, nothing to click
`yash4941692@gmail.com` is seeded in `public.admin_allowlist` and your profile already has
`is_admin = true`, so the **Admin Panel** tab is in the sidebar as soon as you reload.
New allow-listed emails become admins automatically (`bootstrap_admin` trigger).

Add a co-admin later from the Supabase SQL editor:

```sql
insert into public.admin_allowlist (email) values ('friend@example.com') on conflict do nothing;
update public.user_profiles set is_admin = true where lower(email) = 'friend@example.com';
```

Your **display name** comes from Google (`Yash Sharma`). Change what the app calls you in the
account menu (top-right) → **Edit my name** → e.g. `Yash`.

### 5. Fill the question bank (the app starts empty on purpose)
Nothing is ever AI-invented, so papers stay empty until real PYQs are loaded.

- **Admin → Upload & Extract**: pick the subject + chapter (your PDF may span any number of years —
  there is **no year field**), upload it → Gemini reads each question's year/date/shift from beside
  the question → fix anything flagged → crop diagrams (PDF.js → WebP → Supabase Storage) →
  **AI solutions (n)** writes and verifies every solution against the printed answer key → **Publish**.
  Year/date stay hidden metadata and never appear in a paper.
- **Admin → Bulk import**: paste/upload a JSON array of already-verified questions (no Gemini needed).
- **Admin → Manual entry**: type a single question.

Once a chapter has ≥1 question it unlocks on `/chapters`; the other 53 units show "Not Uploaded Yet".

### 6. Optional – nicer domain
Vercel → `fuxjee` → **Settings → Domains → Add** → e.g. `fuxjee.in` → point the DNS records Vercel
shows. Then add `https://your-domain/**` to Supabase → Authentication → **URL Configuration →
Redirect URLs** and set **Site URL** to it (or ask me and I'll do it).

### 7. Future code changes
Run `npm test` before pushing — it typechecks the app and runs both the markup/engine tests and the
render tests (the ones that catch literal LaTeX, stray backticks or a stray `$` reaching a student).

Vercel is connected to GitHub: a push to a working branch only builds a preview, and **merging into
`main` deploys to production by itself** (the merge of PR #2 did exactly that). So the flow is
branch → `npm test` → push → open the PR → merge → wait for the green READY → check the live site.
To ship a branch build without merging, ask me and I will promote that READY deployment to production.

---

## Quick troubleshooting

| Symptom | Fix |
| --- | --- |
| Google button → `redirect_uri_mismatch` | Google console redirect must be exactly `https://vrjelxrbuvynpbcjwmcn.supabase.co/auth/v1/callback` |
| Google button → `provider is not enabled` | Step 3.4 not saved |
| Sign-in returns to a blank/404 page | Supabase → Auth → URL Configuration must list `https://fuxjee.vercel.app/**` |
| `PKCE code verifier not found in storage` | Fixed in `a026240` (the code is now exchanged exactly once). If you still see it, hard-refresh once and sign in again |
| Admin extract says `GEMINI_API_KEY not configured` | Step 2, then redeploy |
| `404 … no longer available to new users` | Google retired that model id. The app now falls back automatically; to pin it, set `GEMINI_MODEL` (current default `gemini-3.5-flash`, fallback `gemini-3.5-flash-lite`) and redeploy |
| `503 … experiencing high demand` | Google-side capacity spike. The server retries with backoff across models and the browser retries once; wait 30–60 s and press the button again |
| Admin extract says `No questions were detected` | Open the **Extraction report** under the toast: it shows the model, `finishReason`, token counts, page count and whether the PDF has a text layer. The server now retries automatically with a looser schema; if both passes come back empty, put a range in **Pages** (e.g. `1-15`) and extract the PDF in slices |
| Extraction report says `no text layer (looks like a scan)` | The PDF is page images. Gemini still reads it, but if the slices keep failing, run the pages through any OCR/"searchable PDF" tool or re-export the PDF from the source |
| Extraction report says `finishReason MAX_TOKENS` | The file is too big/dense for one pass — use the **Pages** box and extract in slices; drafts from every slice are appended |
| Admin extract says `fetch failed` / network | Server couldn't reach Google — retry; browser-side publish + bulk JSON still work |
| `/generate` produces an empty paper | Chapter has 0 questions — Step 5 |
