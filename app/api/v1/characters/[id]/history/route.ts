import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listCharacterHistory } from "@/modules/story/character-history";
import { universeId } from "@/modules/universe/schemas";

export function GET(_request: Request, context: RouteContext<"/api/v1/characters/[id]/history">) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    // Ensure DB initialized cleanly via standard path
    void getDatabase();
    return listCharacterHistory(account.id, id);
  });
}
