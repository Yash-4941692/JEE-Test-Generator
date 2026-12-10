// Copies the PDF.js worker into /public so it can be served as a static asset.
// Runs on postinstall / predev / prebuild.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const candidates = [
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
  "node_modules/pdfjs-dist/build/pdf.worker.mjs",
];

const dest = join(root, "public", "pdf.worker.min.mjs");
mkdirSync(join(root, "public"), { recursive: true });

for (const c of candidates) {
  const src = join(root, c);
  if (existsSync(src)) {
    copyFileSync(src, dest);
    console.log(`[copy-pdf-worker] ${c} -> public/pdf.worker.min.mjs`);
    process.exit(0);
  }
}
console.warn("[copy-pdf-worker] pdfjs worker not found; skipping");
