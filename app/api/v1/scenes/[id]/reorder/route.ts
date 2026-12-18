import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { reorderShots } from "@/modules/story/editing";
import { reorderInput } from "@/modules/story/schemas";

export function POST(request: Request, context: RouteContext<"/api/v1/scenes/[id]/reorder">) {
  return accountMutation(request, async (ownerId) => reorderShots(ownerId,
    z.uuid().parse((await context.params).id), reorderInput.parse(await readJson(request))));
}
