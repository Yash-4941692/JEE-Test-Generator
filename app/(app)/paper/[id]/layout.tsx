import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Generated Paper",
  robots: { index: false, follow: false },
};

export default function PaperLayout({ children }: { children: React.ReactNode }) {
  return children;
}
