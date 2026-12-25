import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { editLocationDraft } from "@/modules/story/references";
import { locationVersionInput, revisionInput } from "@/modules/story/schemas";

const input = locationVersionInput.extend(revisionInput.shape);

export function PATCH(request: Request, context: RouteContext<"/api/v1/location-versions/[id]">) {
  return accountMutation(request, async (actorId) => editLocationDraft(actorId,
    z.uuid().parse((await context.params).id), input.parse(await readJson(request, 256_000))));
}
