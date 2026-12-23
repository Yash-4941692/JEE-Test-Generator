import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Sunday Mock & Real Papers",
  description:
    "Attempt 75-question, 300-mark NTA-pattern JEE Main full-length CBT mocks or official 2025–2026 real past papers with live timer and 5-colour palette.",
  path: "/mock",
});

export default function MockLayout({ children }: { children: React.ReactNode }) {
  return children;
}
