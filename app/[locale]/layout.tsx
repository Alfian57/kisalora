import type { Metadata } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { Toaster } from "sonner";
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

  const t = await getTranslations({ locale, namespace: "notifications" });

  return (
    <html lang={locale} className={`${headingFont.variable} ${bodyFont.variable}`}>
      <body>
        {children}
        <Toaster
          className="kisalora-toaster"
          closeButton
          containerAriaLabel={t("region")}
          expand
          position="bottom-right"
          richColors
          theme="light"
          toastOptions={{ closeButtonAriaLabel: t("dismiss") }}
        />
      </body>
    </html>
  );
}
