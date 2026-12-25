import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { revokeMcpToken } from "@/modules/mcp/tokens";

export function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const account = await requireApiAccount();
    const { id } = await context.params;
    return revokeMcpToken(account.id, id);
  });
}
