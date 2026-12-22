import { Suspense } from "react";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageLoading } from "@/app/loading-state";
import { ownedUniverse } from "../owned-universe";
import { listCollaborators } from "@/modules/universe/collaboration";
import styles from "@/app/workspace.module.css";
import { CollaborationControls } from "../collaboration-controls";
import type { Locale } from "@/i18n/routing";

async function CollaborationContent({ params, locale, t }: {
  params: PageProps<"/[locale]/studio/universes/[id]/collaboration">["params"];
  locale: Locale; t: Awaited<ReturnType<typeof getTranslations<"collaboration">>>;
}) {
  const { id } = await params;
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  if (role !== "owner") notFound();
  const [{ collaboration: copy }, collaborators] = await Promise.all([getMessages(), listCollaborators(ownerId, universe.id)]);
  return <div className={styles.narrow}>
    <a className={styles.breadcrumb} href={path}>{t("back")}</a>
    <h1 className={styles.title}>{t("title")}: {universe.name}</h1>
    <p className={styles.intro}>{t("description")}</p>
    <section className={styles.panel}>
      <p className={styles.cardText}>{t("owner")}: {collaborators.owner.name}</p>
      <CollaborationControls archived={Boolean(universe.archivedAt)} copy={copy} invitations={collaborators.invitations.map((invitation) => ({ ...invitation,
        expiresAt: invitation.expiresAt.toISOString(), createdAt: invitation.createdAt.toISOString() }))} locale={locale}
        members={collaborators.members.map((member) => ({ ...member, joinedAt: member.joinedAt.toISOString() }))} universeId={universe.id} />
    </section>
  </div>;
}

export const instant = false;

export default async function CollaborationPage(props: PageProps<"/[locale]/studio/universes/[id]/collaboration">) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("collaboration")]);
  return <Suspense fallback={<PageLoading label={t("loading")} />}>
    <CollaborationContent locale={locale} params={props.params} t={t} />
  </Suspense>;
}
