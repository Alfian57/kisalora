import Link from "next/link";
import { and, count, desc, eq, gt, isNull } from "drizzle-orm";
import { getLocale, getMessages } from "next-intl/server";
import styles from "@/app/workspace.module.css";
import { getDatabase } from "@/db/client";
import { exportJobs, communityTemplateListings, mockSubscriptions, plans } from "@/db/schema";
import { requireAccount } from "@/lib/auth/session";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { listMcpTokens, type McpTokenSummary } from "@/modules/mcp/tokens";
import { StudioHubHeader } from "../hub/studio-hub-ui";
import { AccountPrivacyPanel } from "./account-privacy-panel";
import { ProfileForm } from "./profile-form";
import css from "./settings.module.css";

function countActiveTokens(tokens: McpTokenSummary[]) {
  const now = Date.now();
  return tokens.filter((t) => !t.revokedAt && (!t.expiresAt || Date.parse(t.expiresAt) > now)).length;
}

export const instant = false;

export default async function SettingsPage() {
  const [locale, { studio: copy, accountPrivacy }] = await Promise.all([
    getLocale(),
    getMessages(),
  ]);
  const isId = locale === "id";
  const account = await requireAccount(locale);
  const db = getDatabase();
  const [tokens, accountExports, activeSubs, [soldListings]] = await Promise.all([
    listMcpTokens(account.id),
    db
      .select({
        id: exportJobs.id,
        status: exportJobs.status,
        fileName: exportJobs.fileName,
        bytes: exportJobs.bytes,
        createdAt: exportJobs.createdAt,
      })
      .from(exportJobs)
      .where(and(eq(exportJobs.ownerUserId, account.id), eq(exportJobs.kind, "account_export")))
      .orderBy(desc(exportJobs.createdAt))
      .limit(50),
    db
      .select({
        planCode: plans.code,
        cancelAtPeriodEnd: mockSubscriptions.cancelAtPeriodEnd,
      })
      .from(mockSubscriptions)
      .innerJoin(plans, eq(plans.id, mockSubscriptions.planId))
      .where(and(eq(mockSubscriptions.ownerUserId, account.id), isNull(mockSubscriptions.endedAt))),
    db
      .select({ total: count() })
      .from(communityTemplateListings)
      .where(and(eq(communityTemplateListings.creatorUserId, account.id), gt(communityTemplateListings.unlockCount, 0))),
  ]);
  const activePaidSub = activeSubs.find((sub) => sub.planCode !== "explorer" && !sub.cancelAtPeriodEnd) ?? null;
  const soldListingsCount = Number(soldListings?.total ?? 0);
  const activeTokens = countActiveTokens(tokens);

  return (
    <div className={css.page}>
      <StudioHubHeader
        title={copy.settings}
        description={isId
          ? "Kelola profil, bahasa antarmuka, integrasi MCP, dan privasi akunmu."
          : "Manage your profile, interface language, MCP access, and account privacy."}
      />

      <div className={css.sections}>
        <section className={css.card} aria-labelledby="settings-profile-heading">
          <div className={css.cardHeaderCopy}>
            <h2 id="settings-profile-heading" className={css.sectionTitle}>
              {isId ? "Profil" : "Profile"}
            </h2>
          </div>
          <ProfileForm
            account={{
              name: account.name,
              email: account.email,
              locale: account.locale,
              avatarUrl: userAvatarUrl(account.id, account.image),
            }}
            copy={copy}
            locale={locale}
          />
        </section>

        <section
          className={css.card}
          aria-labelledby="settings-mcp-heading"
        >
          <div className={css.cardHeader}>
            <div className={css.cardHeaderCopy}>
              <h2 id="settings-mcp-heading" className={css.sectionTitle}>
                {isId ? "Setup MCP & Personal Token" : "MCP Setup & Personal Tokens"}
              </h2>
              <p className={css.muted}>
                {isId
                  ? "Hubungkan agen AI eksternal ke proyek Kisalora memakai token akses personal."
                  : "Connect external AI agents to your Kisalora universes with personal access tokens."}
              </p>
              <span className={css.tokenStatus} data-active={activeTokens > 0 || undefined}>
                {isId
                  ? `${activeTokens} token aktif`
                  : `${activeTokens} active ${activeTokens === 1 ? "token" : "tokens"}`}
              </span>
            </div>
            <Link className={styles.secondary} href={`/${locale}/studio/mcp`}>
              {isId ? "Buka Setup MCP" : "Open MCP Setup"}
            </Link>
          </div>
        </section>

        <AccountPrivacyPanel
          copy={accountPrivacy}
          locale={locale}
          activePaidPlan={activePaidSub?.planCode ?? null}
          soldListingsCount={soldListingsCount}
          initialExports={accountExports.map((row) => ({
            ...row,
            createdAt: row.createdAt.toISOString(),
          }))}
        />
      </div>
    </div>
  );
}
