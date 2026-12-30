import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  deleteTemplateLibraryListing,
  updateListingInput,
  updateTemplateLibraryListing,
} from "@/modules/template-library/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (sellerId) => {
    const listingId = z.uuid().parse((await params).id);
    const input = updateListingInput.parse(await readJson(request));
    return updateTemplateLibraryListing(sellerId, listingId, input);
  });
}

export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (sellerId) => {
    const listingId = z.uuid().parse((await params).id);
    return deleteTemplateLibraryListing(sellerId, listingId);
  });
}
