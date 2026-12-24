import Link from "next/link";
import { Suspense } from "react";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageLoading } from "@/app/loading-state";
import { Icon } from "@/app/studio-icon";
import type { Locale } from "@/i18n/routing";
import { listCollaborators } from "@/modules/universe/collaboration";
import { CollaborationControls } from "../collaboration-controls";
import { ownedUniverse } from "../owned-universe";
import css from "./collaboration.module.css";

async function CollaborationContent({ params, locale, t }: {
  params: PageProps<"/[locale]/studio/universes/[id]/collaboration">["params"];
  locale: Locale;
  t: Awaited<ReturnType<typeof getTranslations<"collaboration">>>;
}) {
  const { id } = await params;
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  if (role !== "owner") notFound();
  const [{ collaboration: copy }, hubT, collaborators] = await Promise.all([
    getMessages(),
    getTranslations("hub"),
    listCollaborators(ownerId, universe.id),
  ]);

  const ownerInitial = collaborators.owner.name.trim().charAt(0).toUpperCase() || "O";

  return (
    <div className={css.page}>
      <header className={css.header}>
        <Link className={css.backLink} href={path}>
          <Icon name="chevronLeft" size={15} />{hubT("overview")}
        </Link>
        <div className={css.hero}>
          <div className={css.heroInfo}>
            <h1><Icon name="users" size={21} />{t("title")} · {universe.name}</h1>
            <p>{t("description")}</p>
          </div>
          <div className={css.pills}>
            <span className={css.pill}>
              <Icon name="users" size={13} />
              {1 + collaborators.members.length} {copy.members.toLowerCase()}
            </span>
            {collaborators.invitations.length > 0 && (
              <span className={`${css.pill} ${css.pillOwner}`}>
                <Icon name="clock" size={13} />
                {collaborators.invitations.length} {copy.pending.toLowerCase()}
              </span>
            )}
          </div>
        </div>
      </header>

      <CollaborationControls
        archived={Boolean(universe.archivedAt)}
        copy={copy}
        owner={{ name: collaborators.owner.name, avatarUrl: collaborators.owner.avatarUrl, initial: ownerInitial, label: t("owner") }}
        invitations={collaborators.invitations.map((invitation) => ({
          ...invitation,
          expiresAt: invitation.expiresAt.toISOString(),
          createdAt: invitation.createdAt.toISOString(),
        }))}
        locale={locale}
        members={collaborators.members.map((member) => ({
          ...member,
          joinedAt: member.joinedAt.toISOString(),
        }))}
        universeId={universe.id}
      />
    </div>
  );
}

export const instant = false;

export default async function CollaborationPage(props: PageProps<"/[locale]/studio/universes/[id]/collaboration">) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("collaboration")]);
  return (
    <Suspense fallback={<PageLoading label={t("loading")} />}>
      <CollaborationContent locale={locale} params={props.params} t={t} />
    </Suspense>
  );
}
