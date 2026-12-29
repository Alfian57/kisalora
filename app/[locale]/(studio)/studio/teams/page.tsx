import { and, eq, isNull } from "drizzle-orm";
import { getLocale, getMessages } from "next-intl/server";
import { getDatabase } from "@/db/client";
import { organizations, universes } from "@/db/schema";
import { requireAccount } from "@/lib/auth/session";
import { listUserTeams } from "@/modules/teams/service";
import { TeamsStudio } from "./teams-studio";

export const instant = false;

export default async function TeamsPage() {
  const [locale, { teams: copy }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAccount(locale);
  const [teams, ownedUniverses] = await Promise.all([
    listUserTeams(account.id),
    getDatabase()
      .select({ id: universes.id, name: universes.name, organizationId: universes.organizationId, organizationName: organizations.name })
      .from(universes)
      .leftJoin(organizations, eq(organizations.id, universes.organizationId))
      .where(and(eq(universes.ownerUserId, account.id), isNull(universes.deletedAt), isNull(universes.archivedAt))),
  ]);

  return (
    <TeamsStudio
      copy={copy}
      currentUserId={account.id}
      teams={teams}
      ownedUniverses={ownedUniverses}
    />
  );
}
