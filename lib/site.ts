import type { Metadata } from "next";

export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "") || "https://fuxjee.vercel.app";

export const SITE_NAME = "Fux your JEE";
export const SITE_SHORT_NAME = "FuxJEE";

export const SITE_TITLE = "Fux your JEE — JEE Main PYQ papers & full-length mocks";
export const SITE_OG_ALT =
  "Fux your JEE — Authentic JEE Main PYQ papers & NTA-pattern full-length CBT mocks";
export const SITE_DESCRIPTION =
  "Generate authentic JEE Main previous-year-question papers (2002–2026), attempt NTA-pattern 75-question full-length CBT mocks, and analyse chapter-wise performance.";

export const SITE_KEYWORDS = [
  "JEE Main",
  "JEE Main PYQ",
  "JEE Main previous year questions",
  "JEE Main mock test",
  "NTA CBT mock test",
  "JEE Main paper generator",
  "JEE Main chapterwise PYQ",
  "JEE Main Physics Chemistry Mathematics PYQ",
  "JEE Main 2025 2026 past papers",
  "Fux your JEE",
  "FuxJEE",
];

/** Public, crawler-indexable routes included in sitemap.xml. */
export const INDEXABLE_ROUTES = [
  { path: "/", changeFrequency: "weekly" as const, priority: 1.0 },
  { path: "/chapters", changeFrequency: "weekly" as const, priority: 0.9 },
  { path: "/generate", changeFrequency: "weekly" as const, priority: 0.9 },
  { path: "/mock", changeFrequency: "weekly" as const, priority: 0.9 },
  { path: "/analytics", changeFrequency: "weekly" as const, priority: 0.85 },
  { path: "/dashboard", changeFrequency: "weekly" as const, priority: 0.8 },
  { path: "/performance", changeFrequency: "monthly" as const, priority: 0.6 },
  { path: "/activity", changeFrequency: "monthly" as const, priority: 0.5 },
  { path: "/feedback", changeFrequency: "monthly" as const, priority: 0.5 },
  { path: "/login", changeFrequency: "monthly" as const, priority: 0.5 },
  { path: "/credits", changeFrequency: "monthly" as const, priority: 0.4 },
  { path: "/privacy", changeFrequency: "yearly" as const, priority: 0.3 },
  { path: "/terms", changeFrequency: "yearly" as const, priority: 0.3 },
] as const;

/** Private / session-specific prefixes kept out of Google Search. */
export const DISALLOWED_ROUTES = [
  "/api/",
  "/auth/",
  "/admin",
  "/mock/run",
  "/mock/report/",
  "/paper/",
] as const;

/** Builds consistent per-page SEO, Open Graph, Twitter, and canonical metadata. */
export function pageMetadata({
  title,
  description,
  path,
  absoluteTitle,
}: {
  title: string;
  description: string;
  path: string;
  absoluteTitle?: boolean;
}): Metadata {
  const fullTitle = absoluteTitle ? title : `${title} · ${SITE_NAME}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      locale: "en_IN",
      url: path,
      siteName: SITE_NAME,
      title: fullTitle,
      description,
      images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: SITE_OG_ALT }],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: ["/opengraph-image"],
    },
  };
}
