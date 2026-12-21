import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { acknowledgeContinuity, readContinuity } from "@/modules/story/checks";

type Context = RouteContext<"/api/v1/shots/[id]/continuity">;
const input = z.strictObject({ warningIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(128) });

export function GET(_request: Request, context: Context) {
  return apiResponse(async () => readContinuity((await requireApiAccount()).id, z.uuid().parse((await context.params).id)));
}

export function POST(request: Request, context: Context) {
  return accountMutation(request, async (actorId) => acknowledgeContinuity(actorId,
    z.uuid().parse((await context.params).id), input.parse(await readJson(request)).warningIds));
}
