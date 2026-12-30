import { mkdir } from "node:fs/promises";
import { and, count, eq, isNull } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { universePreferences, universes, user } from "@/db/schema";
import { getStorageBackend, getStorageRoot } from "@/lib/config";
import { deleteStoredObject } from "@/modules/asset/storage";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import { seedVerdant } from "./verdant";

const welcomeUniverseCopy = {
  en: {
    name: "The Verdant Archive",
    description: "A complete modern-fantasy short film sample: 3 characters with personas and relationships, 3 mapped places, 5 world codex entries, an 8-shot storyboard, and a multi-track Editor timeline.",
    genre: "Modern Fantasy · Mystery",
  },
  id: {
    name: "Arsip Hijau Purba",
    description: "Proyek contoh film pendek fantasi modern yang siap dieksplorasi: 3 karakter lengkap dengan persona & relasi, 3 tempat di peta, 5 entri dunia, storyboard 8 shot, dan timeline Editor multi-track.",
    genre: "Fantasi Modern · Misteri",
  },
} as const;

export type SeedSampleProjectOptions = {
  allowMustChangePassword?: boolean;
};

export async function seedWelcomeSampleProject(
  db: Database,
  ownerId: string,
  locale: string,
  options: SeedSampleProjectOptions = {},
): Promise<string | null> {
  const written: string[] = [];
  const indonesian = new Intl.Locale(locale).language === "id";
  const copy = indonesian ? welcomeUniverseCopy.id : welcomeUniverseCopy.en;
  const projectLanguage = indonesian ? "id" : "en";

  if (getStorageBackend() === "local") {
    await mkdir(getStorageRoot(), { recursive: true });
  }

  try {
    return await db.transaction(async (tx) => {
      const [account] = await tx.select({
        emailVerified: user.emailVerified,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        sampleProjectSeededAt: user.sampleProjectSeededAt,
      }).from(user).where(eq(user.id, ownerId)).for("update");

      if (
        !account
        || !account.emailVerified
        || account.role === "admin"
        || (!options.allowMustChangePassword && account.mustChangePassword)
      ) {
        return null;
      }
      if (account.sampleProjectSeededAt !== null) {
        return null;
      }

      const now = new Date();
      const [{ used }] = await tx.select({ used: count() }).from(universes)
        .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)));

      if (used > 0) {
        await tx.update(user).set({ sampleProjectSeededAt: now, updatedAt: now }).where(eq(user.id, ownerId));
        return null;
      }

      const { limits } = await readEffectivePlan(tx, ownerId);
      if (limits.universes < 1) {
        await tx.update(user).set({ sampleProjectSeededAt: now, updatedAt: now }).where(eq(user.id, ownerId));
        return null;
      }
      await enforceAccountCapacity(tx, ownerId, limits);

      const [entry] = await tx.insert(universes).values({
        ownerUserId: ownerId,
        name: copy.name,
        description: copy.description,
        genre: copy.genre,
        projectLanguage,
        sourceTemplateOrigin: "verdant",
        sourceTemplateId: null,
      }).returning({ id: universes.id });

      const coverAssetId = await seedVerdant(tx, ownerId, entry.id, projectLanguage, limits, written);
      await tx.update(universes).set({ coverAssetId }).where(eq(universes.id, entry.id));
      await tx.insert(universePreferences).values({
        userId: ownerId,
        universeId: entry.id,
        lastMode: "overview",
        lastOpenedAt: now,
      }).onConflictDoNothing();
      await tx.update(user).set({ sampleProjectSeededAt: now, updatedAt: now }).where(eq(user.id, ownerId));

      return entry.id;
    });
  } catch (error) {
    await Promise.allSettled(written.map((objectKey) => deleteStoredObject(objectKey)));
    throw error;
  }
}
