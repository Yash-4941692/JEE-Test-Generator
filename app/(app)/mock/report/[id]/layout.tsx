import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Mock Report",
  alternates: {},
  robots: { index: false, follow: false },
};

export default function MockReportLayout({ children }: { children: React.ReactNode }) {
  return children;
}
