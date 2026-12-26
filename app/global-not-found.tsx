import type { Metadata } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans } from "next/font/google";
import { ErrorScreen } from "@/app/_components/error-screen";
import { getSiteOrigin } from "@/lib/seo";
import "./globals.css";

const headingFont = Cormorant_Garamond({
  subsets: ["latin"],
  variable: "--font-cormorant",
});

const bodyFont = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
});

export const metadata: Metadata = {
  metadataBase: new URL(getSiteOrigin()),
  title: "404 · Page Not Found · Kisalora",
  description: "The requested page could not be found in Kisalora.",
  robots: { index: false, follow: false },
};

export default function GlobalNotFound() {
  return (
    <html className={`${headingFont.variable} ${bodyFont.variable}`} lang="en">
      <body>
        <ErrorScreen
          code="404"
          locale="en"
          showLocaleSwitch
          titleId="not-found-title"
        />
      </body>
    </html>
  );
}
