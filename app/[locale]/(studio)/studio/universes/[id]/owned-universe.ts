import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { ApiError } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { getUniverse, getUniverseRole } from "@/modules/universe/service";

export const ownedUniverse = cache(async (id: string) => {
  const locale = await getLocale();
  const { id: ownerId } = await requireAccount(locale);
  const parsed = universeId.safeParse(id);
  if (!parsed.success) notFound();
  const universe = await getUniverse(ownerId, parsed.data).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const role = await getUniverseRole(ownerId, parsed.data);
  return { ownerId, role, universe, path: `/${locale}/studio/universes/${universe.id}` };
});
