import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * A generated solution is signed before it leaves the server, so the "this is
 * correct" click can prove it is confirming the text we actually wrote instead
 * of arbitrary LaTeX posted by the browser.
 *
 * The key is the same server-only secret the database function expects, so a
 * deployment that can save a solution at all can also sign one.
 */
const PREFIX = "jee-solution-v1";

function digest(latex: string): string {
  return createHash("sha256").update(latex.trim()).digest("hex");
}

export function signSolution(questionId: string, latex: string, secret: string): string {
  return createHmac("sha256", secret).update(`${PREFIX}:${questionId}:${digest(latex)}`).digest("hex");
}

export function solutionSignatureValid(
  questionId: string,
  latex: string,
  signature: string | undefined,
  secret: string | undefined,
): boolean {
  if (!secret || !signature || !questionId || !latex) return false;
  const expected = signSolution(questionId, latex, secret);
  const given = Buffer.from(String(signature).trim().toLowerCase(), "utf8");
  const want = Buffer.from(expected, "utf8");
  if (given.length !== want.length) return false;
  return timingSafeEqual(given, want);
}
