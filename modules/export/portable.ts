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
import { exportUniverse } from "@/modules/story/service";
import { getUniverse } from "@/modules/universe/service";

const extensions: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/webm": "webm", "audio/mpeg": "mp3",
  "audio/wav": "wav", "audio/mp4": "m4a", "audio/aac": "aac",
};

function isNotFound(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function portableProject(ownerId: string, universeId: string, assetIds: string[]) {
  const project = await exportUniverse(ownerId, universeId);
  const access = await getUniverse(ownerId, universeId);
  const assets = assetIds.length ? await getDatabase().select().from(storedImages).where(and(
    eq(storedImages.ownerUserId, access.ownerUserId), eq(storedImages.universeId, access.id),
    isNotNull(storedImages.readyAt), inArray(storedImages.id, assetIds),
  )) : [];
  if (assets.length !== assetIds.length) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (assets.reduce((total, asset) => total + asset.bytes, 0) > 1_000_000_000) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }
  const files = await Promise.all(assets.map(async (asset) => {
    const source = await assetFiles(access.ownerUserId, access.id, asset.assetType, asset.id);
    let resolved: string;
    try {
      resolved = await realpath(source.original);
    } catch (error) {
      if (isNotFound(error)) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      throw error;
    }
    if (resolved !== source.original) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return { asset, path: source.original, archivePath: `media/${asset.id}.${extensions[asset.mime ?? ""] ?? "bin"}` };
  }));
  const zip = new ZipFile();
  const output = new PassThrough();
  zip.on("error", (error: unknown) => output.destroy(error instanceof Error ? error : new Error("ZIP generation failed.")));
  zip.outputStream.on("error", (error: Error) => output.destroy(error));
  zip.outputStream.pipe(output);
  zip.addBuffer(Buffer.from(JSON.stringify({
    schemaVersion: 1, project, assets: files.map(({ asset, archivePath }) => ({
      id: asset.id, name: asset.originalName, type: asset.assetType, mime: asset.mime, bytes: asset.bytes,
      sha256: asset.sha256, path: archivePath,
    })),
  }, null, 2)), "manifest.json");
  for (const story of project.stories) {
    const content = [story.title, ...story.scenes.flatMap((scene) =>
      [scene.title, ...scene.shots.flatMap((shot) => [
        `${shot.title}\n${shot.prompt}`,
        ...shot.dialogue.map((line) => `[${line.startMs}-${line.endMs}ms] ${line.speaker} (${line.spokenLanguage}): ${line.text}`),
      ])])].join("\n\n");
    zip.addBuffer(Buffer.from(content), `prompts/${story.id}.txt`);
  }
  let active: Readable | undefined;
  output.once("close", () => { active?.destroy(); zip.outputStream.unpipe(output); });
  for (const { asset, path, archivePath } of files) {
    zip.addReadStreamLazy(archivePath, { compress: false, size: asset.bytes }, (callback) => {
      void open(path, constants.O_RDONLY | constants.O_NOFOLLOW).then(async (file) => {
        if (output.destroyed) {
          await file.close().catch(() => undefined);
          callback(new Error("The download was closed."), Readable.from([]));
          return;
        }
        let stream: Readable;
        try {
          stream = file.createReadStream();
        } catch (error) {
          await file.close().catch(() => undefined);
          throw error;
        }
        active = stream;
        stream.once("error", (err) => output.destroy(err));
        callback(null, stream);
      }).catch((error: unknown) => {
        const err = isNotFound(error)
          ? new ApiError(404, "NOT_FOUND", "errors.notFound")
          : error instanceof Error ? error : new Error("File unavailable.");
        callback(err, Readable.from([]));
      });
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
    cancel() { output.destroy(); },
  });
}
