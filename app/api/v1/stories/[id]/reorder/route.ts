import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { reorderScenes } from "@/modules/story/editing";
import { reorderInput } from "@/modules/story/schemas";

export function POST(request: Request, context: RouteContext<"/api/v1/stories/[id]/reorder">) {
  return accountMutation(request, async (ownerId) => reorderScenes(ownerId,
    z.uuid().parse((await context.params).id), reorderInput.parse(await readJson(request))));
}
