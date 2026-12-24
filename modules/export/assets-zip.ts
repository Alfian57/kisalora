import "server-only";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { PassThrough, Readable } from "node:stream";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { ZipFile } from "yazl";
import { getDatabase } from "@/db/client";
import { storedImages } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { assetFiles } from "@/modules/asset/storage";
import { getUniverse } from "@/modules/universe/service";

const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
};

function safeBaseName(raw: string | null | undefined, fallback: string) {
  const withoutExt = (raw ?? "").replace(/\.[a-z0-9]{1,6}$/i, "");
  const cleaned = withoutExt
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

export async function exportSelectedAssetsZip(actorId: string, universeId: string, assetIds: string[]) {
  const access = await getUniverse(actorId, universeId);
  const assets = await getDatabase().select().from(storedImages).where(and(
    eq(storedImages.ownerUserId, access.ownerUserId),
    eq(storedImages.universeId, universeId),
    isNotNull(storedImages.readyAt),
    inArray(storedImages.id, assetIds),
  ));
  if (!assets.length) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (assets.reduce((total, asset) => total + asset.bytes, 0) > 1_000_000_000) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }

  const usedNames = new Set<string>();
  const files = await Promise.all(assets.map(async (asset, idx) => {
    const source = await assetFiles(access.ownerUserId, universeId, asset.assetType, asset.id);
    if (await realpath(source.original) !== source.original) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    const ext = extensions[asset.mime ?? ""] ?? "bin";
    const base = safeBaseName(asset.title || asset.originalName, `asset-${idx + 1}`);
    let candidate = `${base}.${ext}`;
    let counter = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${base}-${counter}.${ext}`;
      counter += 1;
    }
    usedNames.add(candidate.toLowerCase());
    return { asset, path: source.original, archivePath: candidate };
  }));

  const zip = new ZipFile();
  const output = new PassThrough();
  zip.on("error", (error: unknown) => output.destroy(error instanceof Error ? error : new Error("ZIP generation failed.")));
  zip.outputStream.on("error", (error: Error) => output.destroy(error));
  zip.outputStream.pipe(output);

  let active: Readable | undefined;
  output.once("close", () => {
    active?.destroy();
    zip.outputStream.unpipe(output);
  });

  for (const { asset, path, archivePath } of files) {
    zip.addReadStreamLazy(archivePath, { compress: false, size: asset.bytes }, (callback) => {
      void open(path, constants.O_RDONLY | constants.O_NOFOLLOW).then(async (file) => {
        if (output.destroyed) {
          await file.close();
          throw new Error("The download was closed.");
        }
        active = file.createReadStream();
        callback(null, active);
      }).catch((error: unknown) => callback(error instanceof Error ? error : new Error("File unavailable."), Readable.from([])));
    });
  }
  zip.end();

  const chunks = output[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await chunks.next();
      if (chunk.done) controller.close();
      else if (Buffer.isBuffer(chunk.value)) controller.enqueue(chunk.value);
      else {
        output.destroy();
        controller.error(new Error("Unexpected ZIP stream data."));
      }
    },
    cancel() {
      output.destroy();
    },
  });
}
