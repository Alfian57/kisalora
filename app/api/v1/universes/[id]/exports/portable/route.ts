import { z } from "zod";
import { connection } from "next/server";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { portableProject } from "@/modules/export/portable";

const selection = z.array(z.uuid()).max(30).refine((ids) => new Set(ids).size === ids.length);

export async function GET(request: Request, ctx: RouteContext<"/api/v1/universes/[id]/exports/portable">) {
  await connection();
  try {
    const account = await requireApiAccount();
    await enforceDbRateLimit({
      key: `portable-export:${account.id}`,
      max: 10,
      windowSeconds: 300,
    });
    const id = z.uuid().parse((await ctx.params).id);
    const ids = selection.parse(new URL(request.url).searchParams.getAll("asset"));
    const archive = await portableProject(account.id, id, ids);
    return new Response(archive, { headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="kisalora-${id}.zip"`,
      "X-Content-Type-Options": "nosniff",
      "Deprecation": "true",
    } });
  } catch (error) {
    return apiResponse(() => { throw error; });
  }
}
