import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { paymentAction } from "@/modules/billing/contracts";
import { simulateCheckout } from "@/modules/billing/service";

export function POST(request: Request, context: RouteContext<"/api/v1/billing/checkout/[id]/simulate">) {
  return accountMutation(request, async (ownerId) => {
    const parsed = paymentAction.parse(await readJson(request));
    return simulateCheckout(
      getDatabase(),
      ownerId,
      z.uuid().parse((await context.params).id),
      parsed.action,
      new Date(),
      { paymentMethodConfirmed: parsed.paymentMethodConfirmed },
    );
  });
}
