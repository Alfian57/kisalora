import { z } from "zod";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listTemplateLibraryListings } from "@/modules/template-library/service";

const templateLibraryQuerySchema = z.object({
  category: z.string().trim().min(1).max(48).optional(),
  genre: z.string().trim().min(1).max(80).optional(),
  q: z.string().trim().min(1).max(80).optional(),
});

export function GET(request: Request) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const url = new URL(request.url);
    const parsed = templateLibraryQuerySchema.parse({
      category: url.searchParams.get("category") || undefined,
      genre: url.searchParams.get("genre") || undefined,
      q: url.searchParams.get("q") || undefined,
    });
    const items = await listTemplateLibraryListings(parsed, account.id);
    return { items };
  });
}
