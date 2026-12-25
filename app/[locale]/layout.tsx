import { Suspense } from "react";
import type { Metadata } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { StudioToaster } from "@/app/studio-toaster";
import { GlobalTextareaEnhancer } from "@/app/textarea-enhancer";
import { routing } from "@/i18n/routing";
import "../globals.css";

const headingFont = Cormorant_Garamond({
  subsets: ["latin"],
  variable: "--font-cormorant",
});

const bodyFont = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
});

export const metadata: Metadata = {
  icons: {
    icon: { url: "/brand/kisalora-favicon.ico", sizes: "16x16 32x32 48x48" },
  },
};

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
