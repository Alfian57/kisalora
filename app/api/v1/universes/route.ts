import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse, apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { universeInput, universeListQuery } from "@/modules/universe/schemas";
import { createUniverse, listUniverses } from "@/modules/universe/service";

export function GET(request: Request) {
  return apiListResponse(async () => {
    const { id } = await requireApiAccount();
    const search = new URL(request.url).searchParams;
    const query = universeListQuery.parse({
      cursor: search.get("cursor") ?? undefined,
      limit: search.get("limit") ?? undefined,
    });
    return listUniverses(id, query);
  });
}

export function POST(request: Request) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    const { id } = await requireApiAccount();
    return createUniverse(id, universeInput.parse(await readJson(request)));
  }, 201);
}
