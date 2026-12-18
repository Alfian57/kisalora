import "server-only";
import { count, isNotNull, isNull, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { storedImages, universes, user } from "@/db/schema";
import { ApiError } from "@/lib/http";

export async function adminOverview(role: string) {
  if (role !== "admin") {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }
  const db = getDatabase();
  const [[accounts], [projects], [storage]] = await Promise.all([
    db.select({ total: count() }).from(user),
    db.select({ total: count() }).from(universes).where(isNull(universes.deletedAt)),
    db.select({ images: count(), bytes: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number) })
      .from(storedImages).where(isNotNull(storedImages.readyAt)),
  ]);
  return { accounts: accounts.total, universes: projects.total, images: storage.images, imageBytes: storage.bytes };
}
