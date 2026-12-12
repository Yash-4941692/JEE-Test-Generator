/**
 * Turns an auth failure into something a person can act on.
 *
 * Supabase reports failures in three shapes and we used to flatten all of them
 * into "Sign-in could not be completed", which is useless both to a student and
 * to whoever has to fix it: the difference between "you cancelled at Google",
 * "your link was already used" and "the redirect URL is not allowed" is the
 * entire diagnosis. Each rule here answers one question — what do I do next —
 * and the raw code is kept so the message can still be reported verbatim.
 */

export interface AuthFailure {
  /** One line, sentence case, no full stop needed. */
  title: string;
  /** What happened and what to do about it. */
  message: string;
  /** The raw code/message from Supabase or Google, shown small and monospaced. */
  detail?: string;
}

const RULES: Array<{ match: RegExp; title: string; message: string }> = [
  {
    match: /access_denied|cancelled|canceled|user_denied/i,
    title: "Sign-in was cancelled",
    message: "Google closed the window before the sign-in finished. Nothing is wrong with your account — start again when you are ready.",
  },
  {
    match: /redirect_uri_mismatch|redirect url.*(not allowed|invalid)|invalid redirect/i,
    title: "This address is not allowed to sign in",
    message: "The sign-in left for Google and came back to an address this project does not trust. The site URL in Supabase must match the address in your browser exactly, including https://.",
  },
  {
    match: /code verifier|code challenge|flow state|both auth code/i,
    title: "The sign-in was finished somewhere else",
    message: "Open the Google button again from this same tab and let it come back on its own. Signing in with the back button, in a second tab, or after clearing cookies mid-way leaves the half-finished attempt unusable.",
  },
  {
    match: /expired|otp_expired/i,
    title: "That link has expired",
    message: "Email links are single-use and short-lived. Request a fresh one — the newest email is the only one that works.",
  },
  {
    match: /rate limit|too many requests|email rate/i,
    title: "Too many sign-in emails",
    message: "Supabase allows only a couple of sign-in emails per hour on this project. Wait an hour, or use Google sign-in, which is not rate limited.",
  },
  {
    match: /provider is not enabled|unsupported provider/i,
    title: "Google sign-in is switched off",
    message: "The Google provider is not enabled for this Supabase project. Enable it under Authentication → Providers → Google.",
  },
  {
    match: /invalid api key|no api key|failed to fetch|network/i,
    title: "Could not reach the sign-in service",
    message: "The browser could not talk to Supabase. This is usually a blocked request or an ad-blocker — retry, and if it keeps happening try a different network.",
  },
  {
    match: /already been used|invalid request|invalid_grant/i,
    title: "That sign-in was already used",
    message: "A sign-in link or code only works once. Start the sign-in again from the beginning.",
  },
];

function tidy(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const text = value.replace(/\+/g, " ").trim();
  if (!text) return undefined;
  return text.length > 240 ? `${text.slice(0, 237)}…` : text;
}

export function describeAuthFailure(input: {
  code?: string | null;
  description?: string | null;
  message?: string | null;
}): AuthFailure {
  const haystack = [input.code, input.description, input.message].filter(Boolean).join(" ");
  const detail = tidy(input.description) ?? tidy(input.message) ?? tidy(input.code);

  for (const rule of RULES) {
    if (rule.match.test(haystack)) {
      return { title: rule.title, message: rule.message, detail: detail ?? tidy(input.code) };
    }
  }

  return {
    title: "Sign-in did not finish",
    message: detail
      ? "The sign-in service reported the message below. It is the exact wording from Supabase, so it can be searched or reported as-is."
      : "The attempt ended without a usable session. Start again from the Google button, and if it repeats, report the message you see.",
    detail: detail ?? tidy(input.code),
  };
}

/**
 * Supabase hands OAuth failures back in the query string on some flows and in
 * the URL fragment on others. Reading only one of them is why a failed sign-in
 * could sit on "Completing sign-in…" forever.
 */
export function readAuthError(url: URL): { code?: string; description?: string } | null {
  const fromQuery = (key: string) => url.searchParams.get(key);
  const hash = url.hash.replace(/^#/, "");
  const fromHash = (key: string) => {
    if (!hash) return null;
    const parsed = new URLSearchParams(hash);
    return parsed.get(key);
  };
  const code = fromQuery("error_code") ?? fromQuery("error") ?? fromHash("error_code") ?? fromHash("error");
  const description =
    fromQuery("error_description") ?? fromHash("error_description") ?? null;
  if (!code && !description) return null;
  return { code: code ?? undefined, description: description ?? undefined };
}
