import { Suspense } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { CenteredCardSkeleton } from "@/app/studio-skeletons";
import { getAccount } from "@/lib/auth/session";
import styles from "@/app/workspace.module.css";
import { InvitationAcceptance } from "@/app/[locale]/(studio)/studio/universes/[id]/collaboration-controls";
import type { Locale } from "@/i18n/routing";

export const metadata = {
  title: "Kisalora project invitation",
  description: "Accept your private Kisalora Studio collaboration invitation to join this creative universe.",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

async function InvitationContent({ params, locale, t }: {
  params: PageProps<"/[locale]/invitations/[token]">["params"];
  locale: Locale; t: Awaited<ReturnType<typeof getTranslations<"collaboration">>>;
}) {
  const [{ token }, account] = await Promise.all([params, getAccount()]);
  const copy = { acceptHint: t("acceptHint"), signInHint: t("signInHint"), accept: t("accept"), working: t("working"),
    invalidInvite: t("invalidInvite"), signIn: t("signIn") };
  return <main className={styles.content}>
    <section className={`${styles.panel} ${styles.narrow}`}>
      <h1 className={styles.title}>{t("acceptTitle")}</h1>
      <InvitationAcceptance copy={copy} locale={locale} signedIn={Boolean(account)} token={token} />
    </section>
  </main>;
}

export default async function InvitationPage(props: PageProps<"/[locale]/invitations/[token]">) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("collaboration")]);
  return <Suspense fallback={<CenteredCardSkeleton label={t("loading")} />}>
    <InvitationContent locale={locale} params={props.params} t={t} />
  </Suspense>;
}
