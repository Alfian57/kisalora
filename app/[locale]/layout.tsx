import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { StudioToaster } from "@/app/studio-toaster";
import { GlobalTextareaEnhancer } from "@/app/textarea-enhancer";
import { routing } from "@/i18n/routing";
import { SEO_COPY, buildSocialMetadata, getSiteOrigin } from "@/lib/seo";
import "../globals.css";

const headingFont = Cormorant_Garamond({
  subsets: ["latin"],
  variable: "--font-cormorant",
});

const bodyFont = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
});

export const viewport: Viewport = {
  themeColor: "#101214",
};

export async function generateMetadata({
  params,
}: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const t = await getTranslations({ locale, namespace: "metadata" });
  const title = t("title");
  const description = t("description");

  return {
    metadataBase: new URL(getSiteOrigin()),
    applicationName: "Kisalora",
    creator: "Kisalora",
    publisher: "Kisalora",
    category: "Creative Tools",
    formatDetection: { telephone: false },
    title: {
      default: title,
      template: "%s · Kisalora",
    },
    description,
    keywords: SEO_COPY[locale].keywords,
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
        { url: "/brand/kisalora-studio-icon.png", sizes: "192x192", type: "image/png" },
        { url: "/brand/kisalora-icon-512.png", sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
    },
    ...buildSocialMetadata({
      locale,
      path: "",
      title,
      description,
      variant: "home",
    }),
  };
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: LayoutProps<"/[locale]">) {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const [t, tt] = await Promise.all([
    getTranslations({ locale, namespace: "notifications" }),
    getTranslations({ locale, namespace: "textarea" }),
  ]);

  return (
    <html lang={locale} className={`${headingFont.variable} ${bodyFont.variable}`}>
      <body>
        {children}
        <GlobalTextareaEnhancer
          labels={{
            expand: tt("expand"),
            close: tt("close"),
            done: tt("done"),
            fallbackTitle: tt("fallbackTitle"),
            characters: tt.raw("characters") as string,
            charactersMax: tt.raw("charactersMax") as string,
            shortcutHint: tt("shortcutHint"),
          }}
        />
        <Suspense fallback={null}>
          <StudioToaster
            dismissLabel={t("dismiss")}
            regionLabel={t("region")}
          />
        </Suspense>
      </body>
    </html>
  );
}
