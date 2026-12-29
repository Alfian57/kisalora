import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import {
  entryInput,
  readUniversePortfolioEditor,
  savePortfolioEntry,
  unpublishPortfolioEntry,
} from "@/modules/portfolio/service";

export function GET(_request: Request, context: RouteContext<"/api/v1/universes/[id]/portfolio">) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    return readUniversePortfolioEditor(account.id, id);
  });
}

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
