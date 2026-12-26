"use client";

import { useParams } from "next/navigation";
import { ErrorScreen } from "@/app/_components/error-screen";
import { type Locale } from "@/i18n/routing";
import { detectLocaleFromPath, extractErrorDigest } from "@/lib/error-copy";

export default function LocaleError({
  error,
  reset,
  retry,
}: {
  error: unknown;
  reset: () => void;
  retry?: () => void;
}) {
  const params = useParams<{ locale?: string }>();
  const rawLocale = typeof params?.locale === "string" ? params.locale : null;
  const locale: Locale = rawLocale === "id"
    ? "id"
    : rawLocale === "en"
      ? "en"
      : detectLocaleFromPath(typeof window !== "undefined" ? window.location.pathname : null);
  const digest = extractErrorDigest(error);
  const handleRetry = retry ?? reset;

  return (
    <ErrorScreen
      code="500"
      digest={digest}
      locale={locale}
      onRetry={handleRetry}
      secondaryHref={`/${locale}`}
    />
  );
}
