import { Suspense } from "react";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { HubPageSkeleton } from "@/app/studio-skeletons";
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
  const { ownerId, role, universe } = await ownedUniverse(id);
  if (role !== "owner") notFound();
  const [{ collaboration: copy }, collaborators] = await Promise.all([
    getMessages(),
    listCollaborators(ownerId, universe.id),
  ]);

  const ownerInitial = collaborators.owner.name.trim().charAt(0).toUpperCase() || "O";

  return (
    <div className={css.page}>
      <CollaborationControls
        projectName={universe.name}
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
    <Suspense fallback={<HubPageSkeleton label={t("loading")} variant="list" rows={5} />}>
      <CollaborationContent locale={locale} params={props.params} t={t} />
    </Suspense>
  );
}
