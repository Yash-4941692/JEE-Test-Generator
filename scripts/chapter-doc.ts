/**
 * Writes `docs/CHAPTERS.md` from `lib/syllabus.ts`.
 *
 *   npm run docs:chapters            # rewrite the file
 *   npm run docs:chapters -- --check # exit 1 if the file is out of date
 *
 * The engine test runs the same comparison, so a doc that drifts from the
 * importer fails `npm test` rather than misleading whoever prepares a file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderChapterDoc } from "../lib/chapter-doc";

const target = fileURLToPath(new URL("../docs/CHAPTERS.md", import.meta.url));
const expected = renderChapterDoc();
const check = process.argv.includes("--check");

if (check) {
  let actual = "";
  try {
    actual = readFileSync(target, "utf8");
  } catch {
    console.error("docs/CHAPTERS.md is missing — run `npm run docs:chapters`.");
    process.exit(1);
  }
  if (actual.trim() !== expected.trim()) {
    console.error("docs/CHAPTERS.md is out of date — run `npm run docs:chapters`.");
    process.exit(1);
  }
  console.log("docs/CHAPTERS.md matches lib/syllabus.ts");
} else {
  writeFileSync(target, expected);
  console.log(`Wrote ${target}`);
}
