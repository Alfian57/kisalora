"use client";

import { Cormorant_Garamond, Plus_Jakarta_Sans } from "next/font/google";
import { ErrorScreen } from "@/app/_components/error-screen";
import { detectLocaleFromPath, extractErrorDigest } from "@/lib/error-copy";
import "./globals.css";

const headingFont = Cormorant_Garamond({
  subsets: ["latin"],
  variable: "--font-cormorant",
});

const bodyFont = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
});

export default function GlobalError({
  error,
  reset,
  retry,
}: {
  error: unknown;
  reset: () => void;
  retry?: () => void;
}) {
  const pathname = typeof window !== "undefined" ? window.location.pathname : "/en";
  const locale = detectLocaleFromPath(pathname);
  const digest = extractErrorDigest(error);
  const handleRetry = retry ?? reset;

  return (
    <html className={`${headingFont.variable} ${bodyFont.variable}`} lang={locale}>
      <head>
        <title>{locale === "id" ? "500 · Kesalahan Server · Kisalora" : "500 · Server Error · Kisalora"}</title>
        <meta content="noindex, nofollow" name="robots" />
      </head>
      <body>
        <ErrorScreen
          code="500"
          digest={digest}
          locale={locale}
          onRetry={handleRetry}
          secondaryHref={`/${locale}`}
          showLocaleSwitch
        />
      </body>
    </html>
  );
}
