/**
 * Server-side wrapper around the text checks: it owns the dictionary, so the
 * rules in `lib/text-quality.ts` stay pure and testable.
 *
 * The word list is read once per process. It is deliberately large (every
 * English word of two to eight letters, ~116k): the rule it feeds is "two
 * distinct words that do not exist", and a short list would turn ordinary
 * technical vocabulary into false accusations.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { textIssues, type TextIssue } from "./text-quality";

let dictionary: Set<string> | null = null;

export function wordList(): Set<string> {
  if (!dictionary) {
    const file = path.join(process.cwd(), "lib", "data", "words.txt");
    dictionary = new Set(
      readFileSync(file, "utf8")
        .split("\n")
        .map((word) => word.trim())
        .filter(Boolean),
    );
  }
  return dictionary;
}

export function assessStatement(statement: string | null | undefined): TextIssue[] {
  if (!statement) return [{ code: "junk_prefix", detail: "no statement" }];
  return textIssues(statement, wordList());
}
