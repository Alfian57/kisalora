import { z } from "zod";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { searchUniverseEntities } from "@/modules/universe/search";

const querySchema = z.object({
  q: z.string().trim().max(120).default(""),
  locale: z.enum(["en", "id"]).default("en"),
});

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    const url = new URL(request.url);
    const parsedQuery = querySchema.parse({
      q: url.searchParams.get("q") ?? "",
      locale: url.searchParams.get("locale") === "id" ? "id" : "en",
    });
    return searchUniverseEntities(actorId, id, parsedQuery.locale, parsedQuery.q);
  });
}
