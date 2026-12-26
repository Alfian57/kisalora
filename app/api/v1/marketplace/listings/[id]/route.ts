import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  deleteMarketplaceListing,
  updateListingInput,
  updateMarketplaceListing,
} from "@/modules/marketplace/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (sellerId) => {
    const listingId = z.uuid().parse((await params).id);
    const input = updateListingInput.parse(await readJson(request));
    return updateMarketplaceListing(sellerId, listingId, input);
  });
}

export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (sellerId) => {
    const listingId = z.uuid().parse((await params).id);
    return deleteMarketplaceListing(sellerId, listingId);
  });
}
