import { headers } from "next/headers";
import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { listMcpTokens } from "@/modules/mcp/tokens";
import styles from "@/app/workspace.module.css";
import { McpAccessPanel } from "./mcp-access-panel";
import { ProfileForm } from "./profile-form";

export const instant = false;

export default async function SettingsPage() {
  const [locale, { studio: copy }, requestHeaders] = await Promise.all([
    getLocale(),
    getMessages(),
    headers(),
  ]);
  const account = await requireAccount(locale);
  const tokens = await listMcpTokens(account.id);
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "127.0.0.1:3000";
  const proto = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("127.0.0.1") || host.startsWith("localhost") ? "http" : "https");
  const origin = process.env.APP_URL?.trim() || `${proto}://${host}`;

  return (
    <>
      <h1 className={styles.title}>{copy.settings}</h1>
      <p className={styles.intro}>{account.email}</p>
      <div style={{ display: "grid", gap: 20, maxWidth: "48rem" }}>
        <section className={styles.panel} aria-label={copy.settings}>
          <ProfileForm account={{ name: account.name, locale: account.locale, avatarUrl: userAvatarUrl(account.id, account.image) }} copy={copy} locale={locale} />
        </section>
        <section className={styles.panel} aria-label="MCP Access">
          <McpAccessPanel initialTokens={tokens} locale={locale} origin={origin} />
        </section>
      </div>
    </>
  );
}
