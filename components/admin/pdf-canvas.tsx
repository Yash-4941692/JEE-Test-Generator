"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Spinner, Toggle } from "@/components/ui";
import { cn } from "@/lib/utils";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type PdfDoc = {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: Record<string, unknown>) => { promise: Promise<void>; cancel: () => void };
  }>;
  destroy: () => Promise<void>;
};

/**
 * Renders a PDF with PDF.js, lets the admin drag a crop rectangle and exports
 * the crop as a compressed WebP, optionally with a high-contrast filter that
 * erases faint grey watermarks behind line diagrams.
 */
export function PdfCanvas({
  file,
  page,
  onPageChange,
  onCropped,
  busy,
}: {
  file: File | null;
  page: number;
  onPageChange: (page: number) => void;
  onCropped: (blob: Blob, rect: Rect) => void | Promise<void>;
  busy?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<PdfDoc | null>(null);
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null);

  const [numPages, setNumPages] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clean, setClean] = useState(false);
  const [threshold, setThreshold] = useState(170);
  const [selection, setSelection] = useState<Rect | null>(null);
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const [previewFilter, setPreviewFilter] = useState(false);

  // Load the document.
  useEffect(() => {
    let cancelled = false;
    if (!file) {
      docRef.current?.destroy().catch(() => undefined);
      docRef.current = null;
      setNumPages(0);
      return;
    }

    (async () => {
      setLoading(true);
      setError(null);
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const data = new Uint8Array(await file.arrayBuffer());
        const loaded = (await pdfjs.getDocument({ data }).promise) as unknown as PdfDoc;
        if (cancelled) {
          void loaded.destroy();
          return;
        }
        docRef.current = loaded;
        setNumPages(loaded.numPages);
        onPageChange(1);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not read this PDF.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  // Render the current page.
  const render = useCallback(async () => {
    const doc = docRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas) return;
    setLoading(true);
    setError(null);
    try {
      renderTaskRef.current?.cancel();
      const pdfPage = await doc.getPage(page);
      const base = pdfPage.getViewport({ scale: 1 });
      const targetWidth = Math.min(860, Math.max(420, wrapRef.current?.clientWidth ?? 700));
      const scale = targetWidth / base.width;
      const viewport = pdfPage.getViewport({ scale });
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = "100%";
      canvas.style.maxWidth = `${Math.floor(viewport.width)}px`;

      const task = pdfPage.render({ canvasContext: ctx, viewport, canvas } as Record<string, unknown>);
      renderTaskRef.current = task;
      await task.promise;

      if (previewFilter) applyWatermarkFilter(ctx, canvas.width, canvas.height, threshold);
    } catch (e) {
      if (!(e instanceof Error) || e.name !== "RenderingCancelledException") {
        setError(e instanceof Error ? e.message : "Could not render this page.");
      }
    } finally {
      setLoading(false);
    }
  }, [page, previewFilter, threshold]);

  useEffect(() => {
    if (docRef.current) void render();
  }, [render]);

  function relativePoint(event: React.PointerEvent<HTMLDivElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.min(canvas.width, Math.max(0, ((event.clientX - rect.left) / rect.width) * canvas.width)),
      y: Math.min(canvas.height, Math.max(0, ((event.clientY - rect.top) / rect.height) * canvas.height)),
      displayWidth: rect.width,
      displayHeight: rect.height,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
    };
  }

  function toRect(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const point = relativePoint(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    startRef.current = { x: point.x, y: point.y };
    setDragging(true);
    setSelection({ x: point.x, y: point.y, w: 0, h: 0 });
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragging || !startRef.current) return;
    const point = relativePoint(event);
    if (!point) return;
    setSelection(toRect(startRef.current, { x: point.x, y: point.y }));
  }

  function handlePointerUp() {
    setDragging(false);
    startRef.current = null;
  }

  async function cropSelection() {
    const canvas = canvasRef.current;
    if (!canvas || !selection || selection.w < 8 || selection.h < 8) return;

    const pad = 6;
    const sx = Math.max(0, Math.floor(selection.x - pad));
    const sy = Math.max(0, Math.floor(selection.y - pad));
    const sw = Math.min(canvas.width - sx, Math.ceil(selection.w + pad * 2));
    const sh = Math.min(canvas.height - sy, Math.ceil(selection.h + pad * 2));

    const out = document.createElement("canvas");
    out.width = sw;
    out.height = sh;
    const ctx = out.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    // White background so transparent PDF areas stay printable.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);

    if (clean) applyWatermarkFilter(ctx, sw, sh, threshold);

    const blob = await new Promise<Blob | null>((resolve) => out.toBlob((b) => resolve(b), "image/webp", 0.92));
    if (!blob) {
      setError("This browser could not encode the crop as WebP.");
      return;
    }
    await onCropped(blob, { x: sx, y: sy, w: sw, h: sh });
    setSelection(null);
  }

  // Selection overlay in display coordinates.
  const canvas = canvasRef.current;
  const overlayStyle = (() => {
    if (!selection || !canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width / canvas.width;
    const scaleY = rect.height / canvas.height;
    return {
      left: selection.x * scaleX,
      top: selection.y * scaleY,
      width: selection.w * scaleX,
      height: selection.h * scaleY,
    };
  })();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
        >
          <Icon name="arrowLeft" size={13} />
        </button>
        <span className="rounded-lg border px-2.5 py-1 text-xs tabular" style={{ borderColor: "var(--border)" }}>
          Page {page} / {numPages || "—"}
        </span>
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => onPageChange(Math.min(numPages, page + 1))}
          disabled={!numPages || page >= numPages}
        >
          <Icon name="arrowRight" size={13} />
        </button>

        <div className="ml-auto flex items-center gap-2">
          <span className="text-[11px] muted">Preview filter</span>
          <Toggle checked={previewFilter} onChange={setPreviewFilter} size="sm" label="Preview watermark filter" />
        </div>
      </div>

      {error && <p className="text-xs" style={{ color: "var(--danger)" }}>{error}</p>}

      <div ref={wrapRef} className="relative overflow-hidden rounded-xl border" style={{ borderColor: "var(--border)", backgroundColor: "#fff" }}>
        {(loading || !file) && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-white/70">
            {file ? <Spinner size={20} /> : <p className="text-xs text-slate-500">Upload a PDF to preview pages</p>}
          </div>
        )}
        <canvas ref={canvasRef} className="block h-auto w-full" />
        <div
          className="absolute inset-0 cursor-crosshair"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {overlayStyle && (
            <div
              className="pointer-events-none absolute border-2 border-indigo-500 bg-indigo-400/20"
              style={overlayStyle}
            />
          )}
        </div>
      </div>

      <p className="text-[11px] muted">Drag on the page to select a diagram region.</p>

      <div className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <Icon name="sparkles" size={13} /> Clean faint watermark
            </p>
            <p className="text-[10px] muted">High-contrast threshold that erases grey watermark text behind line diagrams.</p>
          </div>
          <Toggle checked={clean} onChange={setClean} size="sm" label="Clean watermark" />
        </div>
        {clean && (
          <div className="mt-2">
            <div className="flex items-center justify-between text-[10px] muted">
              <span>Threshold</span>
              <span className="tabular">{threshold}</span>
            </div>
            <input
              type="range"
              min={120}
              max={225}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-full accent-[var(--primary)]"
            />
            <p className="text-[10px] muted">
              Lower = keeps more grey detail · Higher = removes more of the watermark.
            </p>
          </div>
        )}
      </div>

      <button
        className={cn("btn btn-primary btn-sm w-full")}
        onClick={cropSelection}
        disabled={!selection || selection.w < 8 || selection.h < 8 || busy}
      >
        {busy ? <Spinner size={13} /> : <Icon name="crop" size={14} />}
        Crop &amp; attach to question
      </button>
      {selection && (
        <button className="btn btn-ghost btn-sm w-full" onClick={() => setSelection(null)}>
          Clear selection
        </button>
      )}
    </div>
  );
}

/** High-contrast threshold filter: light greys → white, dark ink → black. */
export function applyWatermarkFilter(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  threshold: number,
): void {
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = 255;
      continue;
    }
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const v = lum < threshold ? 0 : 255;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
}
