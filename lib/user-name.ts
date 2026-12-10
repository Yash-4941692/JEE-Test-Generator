import type { User } from "@supabase/supabase-js";
import type { UserProfile } from "./types";

type NameUser = Pick<User, "user_metadata" | "email"> | null | undefined;
type NameProfile = Pick<UserProfile, "display_name" | "email"> | null | undefined;

/**
 * Best human name for an account, in priority order:
 *   1. the name the person chose in the app (`user_profiles.display_name`)
 *   2. the name their identity provider gave us (Google → `full_name` / `name`)
 *   3. a tidied version of the email local part — `yash4941692@…` → `Yash`
 */
export function prettifyEmailLocal(email: string | null | undefined): string {
  const local = (email ?? "").split("@")[0] ?? "";
  // Drop dot/plus/hyphen suffixes ("yash.sharma+jee" → "yash") and any digits.
  const head = local.split(/[._+\-]/)[0] ?? "";
  const letters = head.replace(/[^A-Za-z]/g, "");
  const base = letters.length >= 2 ? letters : local.replace(/[^A-Za-z]/g, "");
  if (!base) return "there";
  return base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
}

export function displayName(user: NameUser, profile: NameProfile): string {
  const chosen = profile?.display_name?.trim();
  if (chosen) return chosen;

  const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
  for (const key of ["full_name", "name", "display_name"] as const) {
    const value = meta[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }

  return prettifyEmailLocal(profile?.email ?? user?.email);
}

export function firstName(user: NameUser, profile: NameProfile): string {
  return displayName(user, profile).split(/\s+/)[0] ?? "there";
}

export function initials(user: NameUser, profile: NameProfile): string {
  const parts = displayName(user, profile)
    .split(/\s+/)
    .filter((p) => /[A-Za-z]/.test(p));
  if (parts.length === 0) return "U";
  const letters = parts.slice(0, 2).map((p) => p.charAt(0).toUpperCase());
  return letters.join("");
}
