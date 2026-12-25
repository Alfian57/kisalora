import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { recordInput } from "@/modules/world/contracts";
import { createWorldRecord } from "@/modules/world/service";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/world-records">) {
  return accountMutation(request, async (ownerId) => createWorldRecord(ownerId,
    z.uuid().parse((await context.params).id), recordInput.parse(await readJson(request, 256_000))), 201);
}
