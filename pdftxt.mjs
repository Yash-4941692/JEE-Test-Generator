import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import fs from "node:fs";
const path = "/tmp/arena-coding-uploads/JEE Main Units & Measurements Previous Year Questions with Answer Key.pdf";
const data = new Uint8Array(fs.readFileSync(path));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true }).promise;
console.log("pages", doc.numPages);
for (const n of [1,2,3,4,5,10]) {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  const txt = tc.items.map(i => i.str).join("");
  console.log("=== page", n, "items", tc.items.length, "chars", txt.length);
  console.log(txt.slice(0, 900));
  const ops = await page.getOperatorList();
  console.log("ops", ops.fnArray.length);
}
