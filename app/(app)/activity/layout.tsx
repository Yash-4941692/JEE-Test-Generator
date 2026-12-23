import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Activity",
  description: "View your generated JEE Main PYQ papers and completed mock test attempts in one place.",
  path: "/activity",
});

export default function ActivityLayout({ children }: { children: React.ReactNode }) {
  return children;
}
