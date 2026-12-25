import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { createMcpToken, listMcpTokens } from "@/modules/mcp/tokens";

export function GET() {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    return { items: await listMcpTokens(account.id) };
  });
}

export function POST(request: Request) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const account = await requireApiAccount();
    const body = await readJson(request, 8_192);
    return createMcpToken(account.id, body);
  }, 201);
}
