import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { recordCommand } from "@/modules/world/contracts";
import { updateWorldRecord } from "@/modules/world/service";

export function POST(request: Request, context: RouteContext<"/api/v1/world-records/[id]">) {
  return accountMutation(request, async (ownerId) => updateWorldRecord(ownerId,
    z.uuid().parse((await context.params).id), recordCommand.parse(await readJson(request, 256_000))));
}
