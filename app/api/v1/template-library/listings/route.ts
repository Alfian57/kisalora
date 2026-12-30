import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import {
  createListingInput,
  listUserTemplateLibraryData,
  publishTemplateLibraryListing,
} from "@/modules/template-library/service";

export function GET() {
  return apiResponse(async () => {
    const { id } = await requireApiAccount();
    return listUserTemplateLibraryData(id);
  });
}

export function POST(request: Request) {
  return accountMutation(
    request,
    async (sellerId) => {
      const input = createListingInput.parse(await readJson(request));
      return publishTemplateLibraryListing(sellerId, input);
    },
    201,
  );
}
