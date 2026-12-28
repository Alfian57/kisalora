import { z } from "zod";
import { getStorageBackend } from "@/lib/config";
import { internalAssetKey, openDevelopmentAsset } from "@/modules/asset/storage";
import { readPublicPortfolioMedia } from "@/modules/portfolio/service";

const paramsSchema = z.object({
  slug: z.string().trim().min(1).max(64),
  entrySlug: z.string().trim().min(1).max(64),
  assetId: z.uuid(),
});

async function handle(
  request: Request,
  context: RouteContext<"/api/v1/public/portfolio/[slug]/[entrySlug]/media/[assetId]">,
  head: boolean,
) {
  const parsed = paramsSchema.safeParse(await context.params);
  if (!parsed.success) return new Response(null, { status: 404 });

  const file = await readPublicPortfolioMedia(
    parsed.data.slug,
    parsed.data.entrySlug,
    parsed.data.assetId,
  );
  if (!file) return new Response(null, { status: 404 });

  const rangeHeader = request.headers.get("range");
  let byteRange: { start: number; end: number } | undefined;
  if (rangeHeader) {
    const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!rangeMatch || (!rangeMatch[1] && !rangeMatch[2])) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.bytes}` } });
    }
    const start = rangeMatch[1] ? Number(rangeMatch[1]) : Math.max(0, file.bytes - Number(rangeMatch[2]));
    const end = rangeMatch[2] && rangeMatch[1] ? Math.min(file.bytes - 1, Number(rangeMatch[2])) : file.bytes - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= file.bytes || end < start) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.bytes}` } });
    }
    byteRange = { start, end };
  }

  const name = encodeURIComponent(file.originalName ?? "asset").replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
  const headers = new Headers({
    "Cache-Control": "public, max-age=300",
    "Content-Type": file.mime ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Content-Disposition": `inline; filename*=UTF-8''${name}`,
    "X-Content-Type-Options": "nosniff",
  });

  if (getStorageBackend() === "local" && process.env.NODE_ENV === "production" && process.env.KISALORA_ENV !== "test") {
    headers.set("X-Accel-Redirect", `/_private_media/${internalAssetKey(file.storageOwnerId, file.universeId, file.assetType, file.id)}`);
    return new Response(null, { headers });
  }

  headers.set("Content-Length", String(file.bytes));
  if (byteRange) {
    headers.set("Content-Length", String(byteRange.end - byteRange.start + 1));
    headers.set("Content-Range", `bytes ${byteRange.start}-${byteRange.end}/${file.bytes}`);
  }
  return new Response(
    head ? null : await openDevelopmentAsset(file.storageOwnerId, file.universeId, file.assetType, file.id, byteRange),
    { status: byteRange ? 206 : 200, headers },
  );
}

export function GET(
  request: Request,
  context: RouteContext<"/api/v1/public/portfolio/[slug]/[entrySlug]/media/[assetId]">,
) {
  return handle(request, context, false);
}

export function HEAD(
  request: Request,
  context: RouteContext<"/api/v1/public/portfolio/[slug]/[entrySlug]/media/[assetId]">,
) {
  return handle(request, context, true);
}
