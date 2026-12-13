import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The paper the server handed out, in one short string.
 *
 * The browser used to read `questions` straight from the database. It cannot
 * any more, which leaves one question: how does a saved paper reload its 25
 * questions tomorrow? Asking the server for arbitrary ids would simply move the
 * old hole — ids are readable (`PHY-COM-118`), so an enumerator could walk the
 * whole bank 150 rows at a time.
 *
 * So the ids are signed when they are chosen. The signature is bound to the
 * exact set, so a request can only ask again for a paper the server itself
 * handed out. Forging one means knowing the server's secret, and getting a real
 * one means drawing a random paper — which is the product working as intended.
 *
 * One secret, two purposes: the same `SOLUTION_TOKEN_SECRET` signs solutions,
 * and the prefix below keeps the two signatures from ever being interchangeable.
 */
const PREFIX = "jee-question-set-v1";

const SECRET_ENV = "SOLUTION_TOKEN_SECRET";

function canonical(ids: string[]): string {
  return ids
    .map((id) => id.trim())
    .filter(Boolean)
    .sort()
    .join(",");
}

export function signQuestionIds(ids: string[], secret: string | undefined = process.env[SECRET_ENV]): string {
  if (!secret) throw new Error("The question signing secret is not configured.");
  return createHmac("sha256", secret).update(`${PREFIX}:${canonical(ids)}`).digest("hex");
}

export function questionIdsSignatureValid(
  ids: string[],
  signature: string | null | undefined,
  secret: string | undefined = process.env[SECRET_ENV],
): boolean {
  if (!secret || !signature || !ids.length) return false;
  let expected: string;
  try {
    expected = signQuestionIds(ids, secret);
  } catch {
    return false;
  }
  const given = Buffer.from(String(signature).trim().toLowerCase(), "utf8");
  const want = Buffer.from(expected, "utf8");
  if (given.length !== want.length) return false;
  return timingSafeEqual(given, want);
}
