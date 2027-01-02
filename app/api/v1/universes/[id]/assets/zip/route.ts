import { z } from "zod";
import { connection } from "next/server";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { assetZipSelection } from "@/modules/asset/library";
import { exportSelectedAssetsZip } from "@/modules/export/assets-zip";

export async function POST(request: Request, ctx: RouteContext<"/api/v1/universes/[id]/assets/zip">) {
  await connection();
  try {
    requireSameOrigin(request);
    const account = await requireApiAccount();
    await enforceDbRateLimit({
      key: `assets-zip:${account.id}`,
      max: 10,
      windowSeconds: 300,
    });
    const id = z.uuid().parse((await ctx.params).id);
    const { ids } = assetZipSelection.parse(await readJson(request));
    const archive = await exportSelectedAssetsZip(account.id, id, ids);
    return new Response(archive, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="kisalora-assets-${id.slice(0, 8)}.zip"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiResponse(() => { throw error; });
  }
}
