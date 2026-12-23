import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Paper Generator",
  description:
    "Generate custom JEE Main PYQ papers in Revision, Practice, Challenge, or Weak Chapter mode with year filters and printable A4 PDF exports.",
  path: "/generate",
});

export default function GenerateLayout({ children }: { children: React.ReactNode }) {
  return children;
}
