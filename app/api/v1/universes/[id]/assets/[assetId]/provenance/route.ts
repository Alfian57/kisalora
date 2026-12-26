import { z } from "zod";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getAssetProvenance } from "@/modules/asset/service";

export function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; assetId: string }> },
) {
  return apiResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const { id: rawUniverseId, assetId: rawAssetId } = await params;
    const universeId = z.uuid().parse(rawUniverseId);
    const assetId = z.uuid().parse(rawAssetId);
    return getAssetProvenance(actorId, universeId, assetId);
  });
}
