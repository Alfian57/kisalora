import { accountMutation } from "@/lib/auth/api";
import { universeId } from "@/modules/universe/schemas";
import { entryInput, savePortfolioEntry, unpublishPortfolioEntry } from "@/modules/portfolio/service";
import { readJson } from "@/lib/http";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/portfolio">) {
  return accountMutation(request, async (ownerId) => {
    const id = universeId.parse((await context.params).id);
    return savePortfolioEntry(ownerId, id, entryInput.parse(await readJson(request)));
  });
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/universes/[id]/portfolio">) {
  return accountMutation(request, async (ownerId) =>
    unpublishPortfolioEntry(ownerId, universeId.parse((await context.params).id)),
  );
}
