import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import {
  createListingInput,
  listUserMarketplaceData,
  publishMarketplaceListing,
} from "@/modules/marketplace/service";

export function GET() {
  return apiResponse(async () => {
    const { id } = await requireApiAccount();
    return listUserMarketplaceData(id);
  });
}

export function POST(request: Request) {
  return accountMutation(
    request,
    async (sellerId) => {
      const input = createListingInput.parse(await readJson(request));
      return publishMarketplaceListing(sellerId, input);
    },
    201,
  );
}
