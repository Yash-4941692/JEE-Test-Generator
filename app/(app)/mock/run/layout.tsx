import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Mock Test Runner",
  alternates: {},
  robots: { index: false, follow: false },
};

export default function MockRunLayout({ children }: { children: React.ReactNode }) {
  return children;
}
