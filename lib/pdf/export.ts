"use client";

/**
 * PDF export.
 *
 * Earlier versions rasterised the off-screen A4 document with html2canvas and
 * assembled the pages with jsPDF. That approach cannot render KaTeX correctly:
 * html2canvas re-implements layout and paints every text run at
 * `lineBoxTop + (ascent + 1px)`, so the numerator of a fraction, the rule and
 * the denominator end up a couple of pixels away from where the browser put
 * them — which is what made division signs look broken in the downloaded file
 * while the screen was perfect.
 *
 * We now hand the document to the browser's own print engine. It paginates the
 * real DOM (with @page rules and `break-inside: avoid`), lays KaTeX out exactly
 * as on screen, and produces a vector PDF whose text is selectable and
 * searchable. The user only has to choose "Save as PDF" as the destination.
 */

export interface ExportOptions {
  docId: string;
}

function waitForImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  if (!images.length) return Promise.resolve();
  return Promise.all(
    images.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.addEventListener("load", () => resolve(), { once: true });
            img.addEventListener("error", () => resolve(), { once: true });
          }),
    ),
  ).then(() => undefined);
}

export async function printDocAsPdf({ docId }: ExportOptions): Promise<void> {
  const source = document.getElementById(docId);
  if (!source) throw new Error("Nothing to export — the document is not mounted yet.");
  if (!source.textContent?.trim()) throw new Error("This document is empty.");

  await waitForImages(source);
  if (document.fonts?.ready) await document.fonts.ready;

  // Only the print root stays visible, so nothing else from the app can leak
  // into the exported pages or add blank ones.
  const root = document.createElement("div");
  root.className = "print-root";
  root.innerHTML = source.innerHTML;

  const cleanup = () => {
    root.remove();
    document.body.classList.remove("printing-doc");
    window.removeEventListener("afterprint", cleanup);
  };

  document.body.appendChild(root);
  document.body.classList.add("printing-doc");
  window.addEventListener("afterprint", cleanup);

  // Two frames: the clone must be laid out and painted before the snapshot.
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))),
  );

  window.print();

  // Some browsers never fire `afterprint` when the dialog is dismissed.
  window.setTimeout(cleanup, 60_000);
}
