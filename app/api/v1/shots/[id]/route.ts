import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { editShot } from "@/modules/story/editing";
import { revisionInput, shotUpdate } from "@/modules/story/schemas";

export function PATCH(request: Request, context: RouteContext<"/api/v1/shots/[id]">) {
  return accountMutation(request, async (ownerId) => editShot(ownerId,
    z.uuid().parse((await context.params).id), shotUpdate.parse(await readJson(request, 256_000))));
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/shots/[id]">) {
  return accountMutation(request, async (ownerId) => editShot(ownerId,
    z.uuid().parse((await context.params).id), revisionInput.parse(await readJson(request, 256_000))));
}
