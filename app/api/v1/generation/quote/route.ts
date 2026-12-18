import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { quoteInput } from "@/modules/generation/contracts";
import { createQuote } from "@/modules/generation/service";

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) =>
    createQuote(getDatabase(), ownerId, quoteInput.parse(await readJson(request))));
}
