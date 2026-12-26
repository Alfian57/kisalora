import { z } from "zod";
import { adminMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  moderateListingInput,
  moderateMarketplaceListing,
} from "@/modules/marketplace/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    const listingId = z.uuid().parse((await params).id);
    const input = moderateListingInput.parse(await readJson(request));
    return moderateMarketplaceListing(adminId, listingId, input);
  });
}
