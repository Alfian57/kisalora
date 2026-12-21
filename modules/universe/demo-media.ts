import "server-only";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import type { Transaction } from "@/db/connect";
import { storedImages } from "@/db/schema";
import { reserveImageBytes } from "@/modules/asset/capacity";
import { assetFiles } from "@/modules/asset/storage";
import type { PlanLimits } from "@/modules/plans/catalog";

const files = [
  { file: "demo/elara-character-sheet.webp", title: ["Elara · character sheet", "Elara · lembar karakter"], section: "References" },
  { file: "marketing/landing/shot-s01.webp", title: ["The entrance", "Pintu masuk"], section: "Storyboard" },
  { file: "marketing/landing/shot-s02.webp", title: ["Elara arrives", "Elara tiba"], section: "Storyboard" },
  { file: "marketing/landing/shot-s03.webp", title: ["The clue", "Petunjuk"], section: "Storyboard" },
] as const;

export async function copyDemoMedia(
  tx: Transaction, ownerId: string, projectId: string, limits: PlanLimits, indonesian: boolean, written: string[],
) {
  const created: string[] = [];
  for (const item of files) {
    const bytes = await readFile(join(process.cwd(), "public", item.file));
    const { width, height } = await sharp(bytes).metadata();
    const id = await reserveImageBytes(tx, ownerId, projectId, bytes.length, limits);
    const { original } = await assetFiles(ownerId, projectId, "image", id, true);
    try {
      await writeFile(original, bytes, { flag: "wx", mode: 0o640 });
      written.push(original);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) written.push(original);
      throw error;
    }
    const now = new Date();
    await tx.update(storedImages).set({
      mime: "image/webp", bytes: bytes.length, width, height, sha256: createHash("sha256").update(bytes).digest("hex"),
      originalName: item.file.split("/").at(-1), title: item.title[indonesian ? 1 : 0],
      folder: indonesian && item.section === "References" ? "Referensi" : item.section,
      tags: ["verdant"], readyAt: now, approvedAt: now,
    }).where(eq(storedImages.id, id));
    created.push(id);
  }
  const [character, ...shots] = created;
  return { character, shots };
}
