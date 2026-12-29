import "server-only";
import { createReadStream } from "node:fs";
import { rm } from "node:fs/promises";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { storedImages } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { createScratchFilePath } from "@/modules/asset/storage";
import { getUniverse } from "@/modules/universe/service";
import { buildUniverseExportArchive, prepareUniverseExport } from "./jobs";

/**
 * Generates a schemaVersion 2 portable archive using the same manifest/coverage
 * pipeline as async export jobs so sync downloads are guaranteed import-compatible.
 */
export async function portableProject(ownerId: string, universeId: string, assetIds: string[]) {
  const access = await getUniverse(ownerId, universeId);
  const db = getDatabase();
  const requested = [...new Set(assetIds)];
  if (requested.length > 0) {
    const ownedRows = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.universeId, access.id),
          inArray(storedImages.id, requested),
          isNotNull(storedImages.readyAt),
          isNull(storedImages.archivedAt),
        ),
      );
    if (ownedRows.length !== requested.length) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
  }
  const baseSpec = requested.length > 0 ? { assetIds: requested } : {};
  const prepared = await prepareUniverseExport(db, {
    universeId: access.id,
    kind: "portable_pack",
    spec: baseSpec,
  });
  const scratchPath = await createScratchFilePath(`portable-sync-${access.id}-${Date.now()}.zip`);
  try {
    await buildUniverseExportArchive(
      db,
      {
        universeId: access.id,
        kind: "portable_pack",
        spec: { ...baseSpec, partialKey: prepared.partialKey },
      },
      scratchPath,
    );
  } catch (error) {
    await rm(scratchPath, { force: true }).catch(() => undefined);
    throw error;
  }

  const nodeStream = createReadStream(scratchPath);
  const cleanup = () => {
    void rm(scratchPath, { force: true }).catch(() => undefined);
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on("data", (chunk: string | Buffer) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      });
      nodeStream.on("end", () => {
        cleanup();
        controller.close();
      });
      nodeStream.on("error", (err) => {
        cleanup();
        controller.error(err);
      });
    },
    cancel() {
      nodeStream.destroy();
      cleanup();
    },
  });
}
