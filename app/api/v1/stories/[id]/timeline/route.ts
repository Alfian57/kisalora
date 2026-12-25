import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { timelineInput } from "@/modules/timeline/contracts";
import { readTimeline, saveTimeline } from "@/modules/timeline/service";

export function GET(_request: Request, context: RouteContext<"/api/v1/stories/[id]/timeline">) {
  return apiResponse(async () => readTimeline((await requireApiAccount()).id, z.uuid().parse((await context.params).id)));
}

export function PUT(request: Request, context: RouteContext<"/api/v1/stories/[id]/timeline">) {
  return accountMutation(request, async (actorId) => saveTimeline(actorId, z.uuid().parse((await context.params).id),
    timelineInput.parse(await readJson(request, 2 * 1024 * 1024))));
}
