import "server-only";
import { PassThrough, type Readable } from "node:stream";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { ZipFile } from "yazl";
import { getDatabase } from "@/db/client";
import { storedImages } from "@/db/schema";
import { getImportPortableMaxBytes } from "@/lib/config";
import { PORTABLE_MAX_ENTRIES } from "./zip-reader";
import { ApiError } from "@/lib/api-error";
import { getAssetStorage, userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { exportUniverse } from "@/modules/story/service";
import { getUniverse } from "@/modules/universe/service";

const extensions: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/webm": "webm", "audio/mpeg": "mp3",
  "audio/wav": "wav", "audio/mp4": "m4a", "audio/aac": "aac",
};

export async function portableProject(ownerId: string, universeId: string, assetIds: string[]) {
  const project = await exportUniverse(ownerId, universeId);
  const access = await getUniverse(ownerId, universeId);
  const assets = assetIds.length ? await getDatabase().select().from(storedImages).where(and(
    eq(storedImages.ownerUserId, access.ownerUserId), eq(storedImages.universeId, access.id),
    isNotNull(storedImages.readyAt), inArray(storedImages.id, assetIds),
  )) : [];
  if (assets.length !== assetIds.length) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (assets.reduce((total, asset) => total + asset.bytes, 0) > getImportPortableMaxBytes()) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }

  const storage = getAssetStorage();
  const files = await Promise.all(assets.map(async (asset) => {
    const objectKey = userMediaObjectKey(access.ownerUserId, access.id, asset.assetType, asset.id);
    if (!(await storage.exists(objectKey))) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return { asset, objectKey, archivePath: `media/${asset.id}.${extensions[asset.mime ?? ""] ?? "bin"}` };
  }));

  const manifest = Buffer.from(JSON.stringify({
    schemaVersion: 1, project, assets: files.map(({ asset, archivePath }) => ({
      id: asset.id, name: asset.originalName, type: asset.assetType, mime: asset.mime, bytes: asset.bytes,
      sha256: asset.sha256, path: archivePath,
    })),
  }, null, 2));
  const prompts = project.stories.map((story) => {
    const content = [story.title, ...story.scenes.flatMap((scene) =>
      [scene.title, ...scene.shots.flatMap((shot) => [
        `${shot.title}\n${shot.prompt}`,
        ...shot.dialogue.map((line) => `[${line.startMs}-${line.endMs}ms] ${line.speaker} (${line.spokenLanguage}): ${line.text}`),
      ])])].join("\n\n");
    return { data: Buffer.from(content), path: `prompts/${story.id}.txt` };
  });
  const overhead = (path: string) => 256 + 2 * Buffer.byteLength(path);
  const bytes = 64 + manifest.length + overhead("manifest.json")
    + prompts.reduce((sum, prompt) => sum + prompt.data.length + overhead(prompt.path), 0)
    + files.reduce((sum, file) => sum + file.asset.bytes + overhead(file.archivePath), 0);
  if (bytes > getImportPortableMaxBytes() || files.length + prompts.length + 1 > PORTABLE_MAX_ENTRIES) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }
  const zip = new ZipFile();
  const output = new PassThrough();
  zip.on("error", (error: unknown) => output.destroy(error instanceof Error ? error : new Error("ZIP generation failed.")));
  zip.outputStream.on("error", (error: Error) => output.destroy(error));
  zip.outputStream.pipe(output);
  zip.addBuffer(manifest, "manifest.json", { compress: false });
  for (const prompt of prompts) zip.addBuffer(prompt.data, prompt.path, { compress: false });
  let active: Readable | undefined;
  output.once("close", () => { active?.destroy(); zip.outputStream.unpipe(output); });
  for (const { asset, objectKey, archivePath } of files) {
    zip.addReadStreamLazy(archivePath, { compress: false, size: asset.bytes }, (callback) => {
      void storage.get(objectKey).then((stream) => {
        if (output.destroyed) {
          stream.destroy();
          callback(new Error("The download was closed."), stream);
          return;
        }
        active = stream;
        stream.once("error", (err) => output.destroy(err));
        callback(null, stream);
      }).catch((error: unknown) => {
        const err = error instanceof Error ? error : new Error("File unavailable.");
        callback(err, new PassThrough());
      });
    });
  }
  zip.end();
  const chunks = output[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await chunks.next();
        if (next.done) { controller.close(); return; }
        const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value as Uint8Array);
        controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() { output.destroy(); },
  });
}
