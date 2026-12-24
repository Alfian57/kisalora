import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { bulkAssetCommand } from "@/modules/asset/library";
import { bulkOrganizeAssets } from "@/modules/asset/service";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/assets/bulk">) {
  return accountMutation(request, async (actorId) => bulkOrganizeAssets(
    actorId,
    z.uuid().parse((await context.params).id),
    bulkAssetCommand.parse(await readJson(request)),
  ));
}
