import { PDFDocument } from "pdf-lib";

/**
 * Cuts a contiguous page range out of a PDF.
 *
 * Big chapter PDFs used to be sent to Gemini whole for every window, which meant ~64 page-images
 * per call. Four of those at once blows through the model's tokens-per-minute budget (the reason
 * five of seven windows came back empty), and each call re-reads pages it does not need. Slicing
 * the file first makes every window a genuinely small request.
 */
export async function slicePdf(bytes: Buffer, startPage: number, endPage: number): Promise<Buffer | null> {
  try {
    const source = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const total = source.getPageCount();
    const from = Math.max(1, Math.min(startPage, total));
    const to = Math.max(from, Math.min(endPage, total));
    if (from === 1 && to === total) return bytes;

    const target = await PDFDocument.create();
    const indices: number[] = [];
    for (let page = from; page <= to; page++) indices.push(page - 1);
    const copied = await target.copyPages(source, indices);
    for (const page of copied) target.addPage(page);

    const saved = await target.save();
    return Buffer.from(saved);
  } catch {
    // A PDF pdf-lib cannot parse still goes to Gemini whole — the caller falls back.
    return null;
  }
}

/**
 * Authoritative page count from the PDF's own structure (the regex probe on raw bytes misses
 * files that store their page tree inside compressed object streams).
 */
export async function countPdfPages(bytes: Buffer): Promise<number | null> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPageCount();
  } catch {
    return null;
  }
}
