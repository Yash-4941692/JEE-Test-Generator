import type { Session, Subject } from "./types";

const PREFIX: Record<Subject, string> = { Physics: "PHY", Chemistry: "CHE", Mathematics: "MAT" };

/** Stable, deterministic question ID shared by the API route and the browser. */
export function makeQuestionId(subject: Subject, year: number, session: Session, statement: string): string {
  let hash = 0;
  const input = `${subject}|${year}|${session}|${statement.replace(/\s+/g, " ").trim().toLowerCase()}`;
  for (let i = 0; i < input.length; i++) hash = (hash * 31 + input.charCodeAt(i)) | 0;
  return `${PREFIX[subject]}-${year}-${session === "Session 2" ? "S2" : "S1"}-${Math.abs(hash)
    .toString(16)
    .toUpperCase()
    .padStart(8, "0")
    .slice(0, 8)}`;
}
