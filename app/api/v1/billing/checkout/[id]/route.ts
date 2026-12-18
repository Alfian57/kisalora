import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { readCheckout } from "@/modules/billing/service";

export function GET(_request: Request, context: RouteContext<"/api/v1/billing/checkout/[id]">) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    return readCheckout(getDatabase(), account.id, z.uuid().parse((await context.params).id));
  });
}
