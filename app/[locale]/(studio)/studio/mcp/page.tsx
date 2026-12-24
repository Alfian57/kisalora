import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { listMcpTokensForSetup } from "@/modules/mcp/tokens";
import { McpStudioClient } from "./mcp-studio-client";

export const instant = false;

export default async function StudioMcpPage() {
  const [locale, requestHeaders] = await Promise.all([getLocale(), headers()]);
  const account = await requireAccount(locale);
  const tokens = await listMcpTokensForSetup(account.id);

  const host =
    requestHeaders.get("x-forwarded-host") ??
    requestHeaders.get("host") ??
    "127.0.0.1:3000";
  const proto =
    requestHeaders.get("x-forwarded-proto") ??
    (host.startsWith("127.0.0.1") || host.startsWith("localhost") ? "http" : "https");
  const origin = process.env.APP_URL?.trim() || `${proto}://${host}`;

  return <McpStudioClient initialTokens={tokens} locale={locale} origin={origin} />;
}
