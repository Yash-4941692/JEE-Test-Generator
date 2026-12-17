import type { Metadata, Viewport } from "next";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { ThemeProvider, themeBootstrapScript } from "@/components/theme-provider";
import { PwaRegistrar } from "@/components/pwa-install";

export const metadata: Metadata = {
  metadataBase: new URL("https://fuxjee.vercel.app"),
  title: {
    default: "Fux your JEE — JEE Main PYQ papers & full-length mocks",
    template: "%s · Fux your JEE",
  },
  description:
    "Generate authentic JEE Main previous-year-question papers, attempt NTA-pattern full-length mock tests, and analyse chapter-wise performance.",
  applicationName: "Fux your JEE",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Fux your JEE",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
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
          <AuthProvider>
            <PwaRegistrar />
            {children}
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
