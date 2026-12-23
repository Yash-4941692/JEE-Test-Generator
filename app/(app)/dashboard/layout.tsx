import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Dashboard",
  description:
    "Overview of your JEE Main PYQ syllabus progress, generated papers, mock test streak, and weak-chapter readiness.",
  path: "/dashboard",
});

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return children;
}
