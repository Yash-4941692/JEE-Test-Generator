import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Coverage & Frequency",
  description:
    "Explore 2002–2026 JEE Main year-wise PYQ coverage and recurring concept-cluster frequencies across Physics, Chemistry, and Mathematics.",
  path: "/analytics",
});

export default function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
