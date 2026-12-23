import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Performance",
  description:
    "Track mock test score trends, subject-wise accuracy, and chapter-level strengths and weaknesses across JEE Main attempts.",
  path: "/performance",
});

export default function PerformanceLayout({ children }: { children: React.ReactNode }) {
  return children;
}
