import { Suspense } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { getUniverse } from "@/modules/universe/service";
import { listCollaborators } from "@/modules/universe/collaboration";
import styles from "@/app/workspace.module.css";
import { CollaborationControls } from "../collaboration-controls";
import { universeId } from "@/modules/universe/schemas";
import type { Locale } from "@/i18n/routing";

async function CollaborationContent({ params, locale, t }: {
  params: PageProps<"/[locale]/studio/universes/[id]/collaboration">["params"];
  locale: Locale; t: Awaited<ReturnType<typeof getTranslations<"collaboration">>>;
}) {
  const { id } = await params;
  const account = await requireAccount(locale);
  const parsedId = universeId.parse(id);
  const project = await getUniverse(account.id, parsedId);
  const collaborators = await listCollaborators(account.id, parsedId);
  const copy = {
    email: t("email"), emailPlaceholder: t("emailPlaceholder"), role: t("role"), editor: t("editor"), reviewer: t("reviewer"), invite: t("invite"),
    inviteCreated: t("inviteCreated"), inviteLink: t("inviteLink"), copyLink: t("copyLink"), members: t("members"),
    pending: t("pending"), noMembers: t("noMembers"), noPending: t("noPending"), remove: t("remove"), revoke: t("revoke"),
    saved: t("saved"), failed: t("failed"),
  };
  return <div className={styles.narrow}>
    <a className={styles.breadcrumb} href={`/${locale}/studio/universes/${parsedId}`}>{t("back")}</a>
    <h1 className={styles.title}>{t("title")}: {project.name}</h1>
    <p className={styles.intro}>{t("description")}</p>
    <section className={styles.panel}>
      <p className={styles.cardText}>{t("owner")}: {collaborators.owner.name}</p>
      <CollaborationControls copy={copy} invitations={collaborators.invitations.map((invitation) => ({ ...invitation,
        expiresAt: invitation.expiresAt.toISOString(), createdAt: invitation.createdAt.toISOString() }))} locale={locale}
        members={collaborators.members.map((member) => ({ ...member, joinedAt: member.joinedAt.toISOString() }))} universeId={parsedId} />
    </section>
  </div>;
}

export const instant = false;

export default async function CollaborationPage(props: PageProps<"/[locale]/studio/universes/[id]/collaboration">) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("collaboration")]);
  return <Suspense fallback={<p role="status">{t("loading")}</p>}>
    <CollaborationContent locale={locale} params={props.params} t={t} />
  </Suspense>;
}
