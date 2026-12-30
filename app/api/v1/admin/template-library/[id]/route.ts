import { z } from "zod";
import { adminMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  moderateListingInput,
  moderateTemplateLibraryListing,
} from "@/modules/template-library/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    const listingId = z.uuid().parse((await params).id);
    const input = moderateListingInput.parse(await readJson(request));
    return moderateTemplateLibraryListing(adminId, listingId, input);
  });
}
