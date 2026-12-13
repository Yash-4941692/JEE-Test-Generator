import type { Metadata, Viewport } from "next";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { ThemeProvider, themeBootstrapScript } from "@/components/theme-provider";

export const metadata: Metadata = {
  metadataBase: new URL("https://fuxjee.vercel.app"),
  title: {
    default: "Fux your JEE — JEE Main PYQ papers & full-length mocks",
    template: "%s · Fux your JEE",
  },
  description:
    "Generate authentic JEE Main previous-year-question papers, attempt NTA-pattern full-length mock tests, and analyse chapter-wise performance.",
  applicationName: "Fux your JEE",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f6fb" },
    { media: "(prefers-color-scheme: dark)", color: "#070b18" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrapScript }} />
      </head>
      <body className="font-sans antialiased">
        <ThemeProvider>
          <AuthProvider>{children}</AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
