"use client";

import { useLocale } from "next-intl";
import { ErrorScreen } from "@/app/_components/error-screen";
import type { Locale } from "@/i18n/routing";
import { extractErrorDigest } from "@/lib/error-copy";

export default function StudioError({
  error,
  reset,
  retry,
}: {
  error: unknown;
  reset: () => void;
  retry?: () => void;
}) {
  const rawLocale = useLocale();
  const locale: Locale = rawLocale === "id" ? "id" : "en";
  const digest = extractErrorDigest(error);
  const handleRetry = retry ?? reset;

  return (
    <ErrorScreen
      code="500"
      compact
      digest={digest}
      locale={locale}
      onRetry={handleRetry}
      secondaryHref={`/${locale}/studio`}
    />
  );
}
