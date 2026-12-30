import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { unlockTemplateLibraryListing } from "@/modules/template-library/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (memberId) => {
    await enforceDbRateLimit({ key: `template-library-unlock:${memberId}`, max: 20, windowSeconds: 60 });
    const listingId = z.uuid().parse((await params).id);
    return unlockTemplateLibraryListing(memberId, listingId);
  });
}
