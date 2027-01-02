import { z } from "zod";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { buildNleExportZip } from "@/modules/export/nle-export";
import { universeId } from "@/modules/universe/schemas";

const nleExportInput = z.strictObject({
  includeMedia: z.boolean().default(true),
  includeAudioStems: z.boolean().default(true),
});

export async function POST(
  request: Request,
  context: RouteContext<"/api/v1/stories/[id]/timeline/nle-export">,
) {
  try {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const { id: actorId } = await requireApiAccount();
    await enforceDbRateLimit({
      key: `timeline:nle-export:${actorId}`,
      max: 10,
      windowSeconds: 300,
    });
    const storyId = universeId.parse((await context.params).id);
    const hasJson = request.headers.get("content-type")?.toLowerCase().includes("application/json");
    const body = hasJson ? nleExportInput.parse(await readJson(request, 16_000)) : { includeMedia: true, includeAudioStems: true };
    const pack = await buildNleExportZip(actorId, storyId, body);
    return new Response(new Uint8Array(pack.buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${pack.fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Kisalora-Nle-Clips": String(pack.clipCount),
        "X-Kisalora-Nle-Stems": pack.stemsIncluded.join(",") || "none",
      },
    });
  } catch (error) {
    return apiResponse(() => {
      throw error;
    });
  }
}
