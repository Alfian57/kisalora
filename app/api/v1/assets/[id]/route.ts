import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { assetMetadata } from "@/modules/asset/library";
import { deleteArchivedAsset, organizeAsset } from "@/modules/asset/service";

export function PATCH(request: Request, context: RouteContext<"/api/v1/assets/[id]">) {
  return accountMutation(request, async (ownerId) => organizeAsset(ownerId,
    z.uuid().parse((await context.params).id), assetMetadata.parse(await readJson(request))));
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/assets/[id]">) {
  return accountMutation(request, async (ownerId) =>
    deleteArchivedAsset(ownerId, z.uuid().parse((await context.params).id)));
}
