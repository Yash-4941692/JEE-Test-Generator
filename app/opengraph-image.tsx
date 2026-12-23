import { ImageResponse } from "next/og";
import { TOTAL_UNITS } from "@/lib/syllabus";

export const alt = "Fux your JEE — Authentic JEE Main PYQ papers & NTA-pattern full-length CBT mocks";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background: "linear-gradient(135deg, #070b18 0%, #111834 55%, #1e1b4b 100%)",
          color: "#f8fafc",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "16px",
              fontSize: "28px",
              fontWeight: 800,
              letterSpacing: "-0.02em",
            }}
          >
            <div
              style={{
                width: "48px",
                height: "48px",
                borderRadius: "14px",
                background: "#4f46e5",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "24px",
                fontWeight: 900,
              }}
            >
              F
            </div>
            <span>Fux your JEE</span>
          </div>
          <div
            style={{
              fontSize: "20px",
              fontWeight: 600,
              color: "#a5b4fc",
              background: "rgba(79, 70, 229, 0.2)",
              border: "1px solid rgba(165, 180, 252, 0.35)",
              padding: "8px 18px",
              borderRadius: "999px",
            }}
          >
            2002–2026 Authentic PYQs
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px", maxWidth: "960px" }}>
          <div
            style={{
              fontSize: "62px",
              fontWeight: 900,
              lineHeight: 1.08,
              letterSpacing: "-0.03em",
            }}
          >
            JEE Main PYQ Papers &amp; Full-Length CBT Mocks
          </div>
          <div style={{ fontSize: "28px", lineHeight: 1.4, color: "#cbd5e1" }}>
            Generate chapter-wise papers, rehearse 75-question NTA mocks, and diagnose weak chapters.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: "32px",
            borderTop: "1px solid rgba(148, 163, 184, 0.25)",
            paddingTop: "28px",
            fontSize: "22px",
            color: "#e2e8f0",
          }}
        >
          <span>{TOTAL_UNITS} Syllabus Chapters</span>
          <span>·</span>
          <span>75 Q / 300 Marks NTA Pattern</span>
          <span>·</span>
          <span>Physics · Chemistry · Mathematics</span>
        </div>
      </div>
    ),
    { ...size },
  );
}
