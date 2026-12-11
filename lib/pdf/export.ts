"use client";

import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

/**
 * Paginates an off-screen A4 document into real pages (never breaking a
 * question across pages), rasterises each page and assembles a downloadable
 * PDF with page numbers.
 */

const PAGE_W = 794; // A4 @ 96dpi
const PAGE_H = 1123;
const PAD_TOP = 56;
const PAD_BOTTOM = 64;
const CONTENT_H = PAGE_H - PAD_TOP - PAD_BOTTOM;

async function inlineImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map(async (img) => {
      try {
        const src = img.getAttribute("src") ?? "";
        if (!src || src.startsWith("data:")) return;
        const res = await fetch(src, { mode: "cors" });
        if (!res.ok) return;
        const blob = await res.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        img.src = dataUrl;
        await img.decode().catch(() => undefined);
      } catch {
        /* keep the original src if CORS blocks us */
      }
    }),
  );
}

function fallbackPrint(docId: string): void {
  const el = document.getElementById(docId);
  if (!el) return;

  // Re-use the live document's own styles (KaTeX fonts included) and let the
  // browser paginate with @page rules instead of rasterising.
  const root = document.createElement("div");
  root.className = "print-root";
  root.innerHTML = el.innerHTML;
  document.body.appendChild(root);
  document.body.classList.add("printing-doc");

  const cleanup = () => {
    root.remove();
    document.body.classList.remove("printing-doc");
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 2000);
  }, 350);
}

export interface ExportOptions {
  docId: string;
  fileName: string;
  headerTitle: string;
}

export async function exportDocToPdf({ docId, fileName, headerTitle }: ExportOptions): Promise<void> {
  const source = document.getElementById(docId);
  if (!source) throw new Error("Nothing to export — document not mounted yet.");

  const pageRoot = source.querySelector(".pdf-page") as HTMLElement | null;
  if (!pageRoot) throw new Error("Export document is empty.");

  await inlineImages(pageRoot);
  if (document.fonts?.ready) await document.fonts.ready;

  const header = pageRoot.querySelector<HTMLElement>("[data-pdf-header]");
  const blocks = Array.from(pageRoot.querySelectorAll<HTMLElement>("[data-pdf-block]"));

  // A4 docs are fixed-width so layout measurements are stable.
  pageRoot.style.width = `${PAGE_W}px`;
  const headerHeight = header ? header.getBoundingClientRect().height + 8 : 0;

  const RUNNING_HEADER = 34;
  type PagePlan = { header: boolean; blocks: HTMLElement[] };
  const pages: PagePlan[] = [];
  let current: PagePlan = { header: true, blocks: [] };
  let used = headerHeight + RUNNING_HEADER;

  for (const block of blocks) {
    const h = block.getBoundingClientRect().height + 4;

    if (h > CONTENT_H) {
      // Oversized block: isolate it on its own page and scale it down.
      if (current.blocks.length) {
        pages.push(current);
        current = { header: false, blocks: [] };
      }
      block.dataset.scaleDown = String(Math.min(1, CONTENT_H / h));
      pages.push({ header: current.header, blocks: [block] });
      current = { header: false, blocks: [] };
      used = 0;
      continue;
    }

    if (used + h > CONTENT_H && current.blocks.length > 0) {
      pages.push(current);
      current = { header: false, blocks: [] };
      used = RUNNING_HEADER;
    }
    current.blocks.push(block);
    used += h;
  }
  if (current.blocks.length) pages.push(current);
  if (!pages.length) pages.push({ header: true, blocks: [] });

  // Build a rendering host.
  const host = document.createElement("div");
  host.className = "pdf-render-host";
  document.body.appendChild(host);

  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
  const totalPages = pages.length;
  let firstPage = true;

  try {
    for (let i = 0; i < pages.length; i++) {
      const plan = pages[i];
      const pageEl = document.createElement("div");
      pageEl.className = "pdf-page";

      if (plan.header && header) {
        pageEl.appendChild(header.cloneNode(true));
      } else {
        const running = document.createElement("div");
        running.style.cssText = "display:flex;justify-content:space-between;font-size:9px;color:#64748b;border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin-bottom:12px;";
        running.innerHTML = `<span>${escapeHtml(headerTitle)}</span><span>Page ${i + 1} of ${totalPages}</span>`;
        pageEl.appendChild(running);
      }

      for (const block of plan.blocks) {
        const clone = block.cloneNode(true) as HTMLElement;
        const scale = Number(block.dataset.scaleDown ?? 1);
        if (scale < 1) {
          clone.style.transform = `scale(${scale})`;
          clone.style.transformOrigin = "top left";
          clone.style.width = `${100 / scale}%`;
        }
        pageEl.appendChild(clone);
      }

      host.appendChild(pageEl);

      // Raster scale and quality matter for maths: a fraction bar is ~1 CSS px,
      // so at scale 2 a JPEG turns it into a blurred smear that reads as "the
      // line moved up". 2.5x keeps the bar solid and the glyph edges clean.
      const canvas = await html2canvas(pageEl, {
        backgroundColor: "#ffffff",
        scale: 2.5,
        useCORS: true,
        logging: false,
        windowWidth: PAGE_W,
        width: PAGE_W,
        height: PAGE_H,
      });

      const img = canvas.toDataURL("image/jpeg", 0.96);
      if (!firstPage) doc.addPage();
      doc.addImage(img, "JPEG", 0, 0, 210, 297);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(120, 130, 150);
      doc.text(`${headerTitle}  ·  Page ${i + 1} of ${totalPages}`, 105, 291, { align: "center" });
      firstPage = false;

      pageEl.remove();
    }
  } catch (error) {
    console.error("[pdf] export failed", error);
    fallbackPrint(docId);
    throw new Error("Direct PDF generation was blocked by the browser, so I opened the print dialog instead. Choose “Save as PDF”.");
  } finally {
    host.remove();
  }

  doc.save(fileName);
}

function escapeHtml(input: string): string {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
