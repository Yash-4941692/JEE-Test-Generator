/**
 * Who this site belongs to.
 *
 * The owner is the one person who should never see their own watermark: they
 * already know where the questions came from, and the mark would only be in the
 * way while they check a paper. Administrators count too — the person who runs
 * the bank is not the person it needs to protect it from.
 *
 * The email list exists because the owner signs in with Google, where the
 * account is an email rather than a database role; the admin flag is checked
 * as well so this keeps working if the owner ever changes address.
 */
export const OWNER_EMAILS = ["yash4941692@gmail.com"];

export function isOwner(email: string | null | undefined, isAdmin = false): boolean {
  if (isAdmin) return true;
  const normalised = (email ?? "").trim().toLowerCase();
  return normalised.length > 0 && OWNER_EMAILS.includes(normalised);
}
