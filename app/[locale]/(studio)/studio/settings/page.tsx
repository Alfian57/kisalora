import Link from "next/link";
import { getLocale, getMessages } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { requireAccount } from "@/lib/auth/session";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { listMcpTokens, type McpTokenSummary } from "@/modules/mcp/tokens";
import styles from "@/app/workspace.module.css";
import { ProfileForm } from "./profile-form";

function countActiveTokens(tokens: McpTokenSummary[]) {
  const now = Date.now();
  return tokens.filter((t) => !t.revokedAt && (!t.expiresAt || Date.parse(t.expiresAt) > now)).length;
}

export const instant = false;

export default async function SettingsPage() {
  const [locale, { studio: copy }] = await Promise.all([
    getLocale(),
    getMessages(),
  ]);
  const isId = locale === "id";
  const account = await requireAccount(locale);
  const tokens = await listMcpTokens(account.id);
  const activeTokens = countActiveTokens(tokens);

  return (
    <>
      <h1 className={styles.title}>{copy.settings}</h1>
      <p className={styles.intro}>{account.email}</p>
      <div style={{ display: "grid", gap: 20, maxWidth: "48rem" }}>
        <section className={styles.panel} aria-label={copy.settings}>
          <ProfileForm
            account={{
              name: account.name,
              locale: account.locale,
              avatarUrl: userAvatarUrl(account.id, account.image),
            }}
            copy={copy}
            locale={locale}
          />
        </section>

        <section
          className={styles.panel}
          aria-label={isId ? "Setup MCP & Personal Token" : "MCP Setup & Personal Tokens"}
          style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 14 }}
        >
          <div style={{ display: "grid", gap: 4, minWidth: 0, flex: "1 1 18rem" }}>
            <h2 style={{ margin: 0, fontSize: "1.05rem", display: "flex", alignItems: "center", gap: 8 }}>
              <Icon name="network" size={18} />
              <span>{isId ? "Setup MCP & Personal Token" : "MCP Setup & Personal Tokens"}</span>
            </h2>
            <p style={{ margin: 0, opacity: 0.8, fontSize: "0.86rem" }}>
              {isId
                ? `Hubungkan Claude Code, Codex CLI, atau Antigravity dengan auto-fill personal token (${activeTokens} token aktif).`
                : `Connect Claude Code, Codex CLI, or Antigravity with automatic personal token fill (${activeTokens} active tokens).`}
            </p>
          </div>
          <Link className={styles.primary} href={`/${locale}/studio/mcp`} style={{ minWidth: "10.5rem" }}>
            <Icon name="network" size={15} />
            <span>{isId ? "Buka Setup MCP" : "Open MCP Setup"}</span>
          </Link>
        </section>
      </div>
    </>
  );
}
