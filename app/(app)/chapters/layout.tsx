import type { Metadata } from "next";
import { TOTAL_UNITS } from "@/lib/syllabus";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Syllabus & Chapters",
  description: `Browse all ${TOTAL_UNITS} NTA JEE Main Physics, Chemistry, and Mathematics syllabus chapters with live PYQ counts and chapter selection.`,
  path: "/chapters",
});

export default function ChaptersLayout({ children }: { children: React.ReactNode }) {
  return children;
}
