import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { trailerGenerateInput } from "@/modules/trailer/contracts";
import { generateUniverseTrailer, listUniverseTrailers } from "@/modules/trailer/service";

export function GET(
  _request: Request,
  context: RouteContext<"/api/v1/universes/[id]/trailer">,
) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const universeId = z.uuid().parse((await context.params).id);
    const items = await listUniverseTrailers(account.id, universeId);
    return { items };
  });
}

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/universes/[id]/trailer">,
) {
  return accountMutation(request, async (ownerId) => {
    const universeId = z.uuid().parse((await context.params).id);
    const body = trailerGenerateInput.parse(await readJson(request));
    return generateUniverseTrailer(ownerId, universeId, body);
  }, 201);
}
