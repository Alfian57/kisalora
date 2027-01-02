"use client";

import { useCallback, useRef, useState } from "react";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import type { AdminAiProvidersOverview } from "@/modules/admin/ai-providers";
import { activeAiProviders, type ActiveAiProvider } from "@/modules/generation/model-registry";
import { AdminHeading, AdminStatus } from "../admin-ui";
import styles from "../admin.module.css";
import { ProviderBillingCard } from "./provider-billing-card";
import { ProviderCredentialsCard } from "./provider-credentials-card";
import { AiProviderLogo } from "./provider-logos";
import { ProviderSettingsCard } from "./provider-settings-card";
import { ReauthDialog } from "./reauth-dialog";

const PROVIDER_TABS: readonly ActiveAiProvider[] = activeAiProviders;

function formatCompactUsd(microUsd: number): string {
  return `$${(microUsd / 1_000_000).toFixed(microUsd >= 1_000_000 ? 2 : 4)}`;
}

export function AiProvidersConsole({
  initialOverview,
  locale,
  title,
  description,
}: {
  initialOverview: AdminAiProvidersOverview;
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const { params, pushLocal } = useBrowseUrl();
  const [overview, setOverview] = useState<AdminAiProvidersOverview>(initialOverview);
  const rawProvider = params.get("provider");
  const activeTab: ActiveAiProvider = PROVIDER_TABS.includes(rawProvider as ActiveAiProvider)
    ? (rawProvider as ActiveAiProvider)
    : "elevenlabs";
  const [reauthOpen, setReauthOpen] = useState(false);
  const pendingRetryRef = useRef<(() => Promise<void>) | null>(null);

  const refreshOverview = useCallback(async () => {
    const res = await fetch("/api/v1/admin/ai-providers", { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as { data?: AdminAiProvidersOverview };
    if (json.data) setOverview(json.data);
  }, []);

  const handleReauthRequired = useCallback((retry: () => Promise<void>) => {
    pendingRetryRef.current = retry;
    setReauthOpen(true);
  }, []);

  const handleReauthVerified = useCallback(
    async (ttlSeconds: number) => {
      setReauthOpen(false);
      setOverview((prev) => ({ ...prev, reauth: { verified: true, ttlSeconds } }));
      notifySuccess(
        isId
          ? "Verifikasi ulang admin berhasil (berlaku 15 menit)."
          : "Admin step-up verified (valid for 15 minutes).",
      );
      const retry = pendingRetryRef.current;
      pendingRetryRef.current = null;
      if (retry) {
        await retry();
      } else {
        await refreshOverview();
      }
    },
    [isId, refreshOverview],
  );

  const activeSnapshot =
    overview.providers.find((p) => p.provider === activeTab) ?? overview.providers[0];
  const disabledProviders = overview.providers.filter((p) => !p.config.enabled);

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={title}
        description={description}
        action={(
          <div className={styles.aiHeaderMeta}>
            <div className={styles.aiModePair}>
              <AdminStatus tone={overview.generationMode === "live" ? "success" : "warning"}>
                Media: {overview.generationMode}
              </AdminStatus>
              <span className={styles.aiModeSep} aria-hidden="true">·</span>
              <AdminStatus tone={overview.llmMode === "live" ? "success" : "warning"}>
                LLM: {overview.llmMode}
              </AdminStatus>
            </div>
            <button
              type="button"
              className={`${overview.reauth.verified ? workspace.secondary : workspace.primary} ${styles.aiActionBtn}`}
              onClick={() => {
                pendingRetryRef.current = null;
                setReauthOpen(true);
              }}
            >
              <Icon name={overview.reauth.verified ? "unlock" : "lock"} size={14} />
              {overview.reauth.verified
                ? (isId ? "Sesi Sensitif Terbuka" : "Sensitive Controls Unlocked")
                : (isId ? "Buka Akses Sensitif" : "Unlock Sensitive Controls")}
            </button>
          </div>
        )}
      />

      {disabledProviders.length > 0 && (
        <p className={styles.notice} data-tone="warning" role="status">
          {isId
            ? `Provider nonaktif: ${disabledProviders.map((p) => p.displayName).join(", ")}. Semua model milik provider tersebut disembunyikan dari pengguna, dan fitur otomatis beralih ke provider aktif yang tersisa.`
            : `Disabled providers: ${disabledProviders.map((p) => p.displayName).join(", ")}. Models from disabled providers are hidden from users, and automated AI features automatically adapt to remaining active providers.`}
        </p>
      )}

      <div className={styles.aiProviderTabs} role="tablist" aria-label={title}>
        {overview.providers.map((item) => {
          const selected = item.provider === activeTab;
          const activeKeyCount = item.keys.filter((k) => k.enabled).length;
          const todaySpend = item.spend.todayCommittedMicroUsd + item.spend.todayReservedMicroUsd;
          return (
            <button
              key={item.provider}
              type="button"
              role="tab"
              aria-selected={selected}
              className={styles.aiProviderTab}
              onClick={() => pushLocal({ provider: item.provider === "elevenlabs" ? null : item.provider })}
            >
              <span className={styles.aiProviderTabHead}>
                <span className={styles.aiProviderTabName}>
                  <AiProviderLogo provider={item.provider} size={18} />
                  <span>{item.displayName}</span>
                </span>
                <AdminStatus tone={item.config.enabled ? "success" : "neutral"}>
                  {item.config.enabled ? (isId ? "Aktif" : "Active") : (isId ? "Nonaktif" : "Off")}
                </AdminStatus>
              </span>
              <span className={styles.aiProviderTabMeta}>
                <span>
                  {item.config.enabled
                    ? `${item.models.enabled}/${item.models.total} ${isId ? "model aktif" : "active models"}`
                    : `0/${item.models.total} ${isId ? "aktif" : "active"}`}
                </span>
                <span aria-hidden="true">·</span>
                <span>{activeKeyCount} {isId ? "kunci" : "keys"}</span>
                <span aria-hidden="true">·</span>
                <span>{formatCompactUsd(todaySpend)}</span>
              </span>
            </button>
          );
        })}
      </div>

      {activeSnapshot && (
        <div key={`${activeSnapshot.provider}:${activeSnapshot.config.updatedAt}`} className={styles.sectionStack}>
          <ProviderBillingCard snapshot={activeSnapshot} isId={isId} />
          <ProviderSettingsCard
            snapshot={activeSnapshot}
            isId={isId}
            onUpdated={refreshOverview}
            onReauthRequired={handleReauthRequired}
          />
          <ProviderCredentialsCard
            snapshot={activeSnapshot}
            isId={isId}
            onUpdated={refreshOverview}
            onReauthRequired={handleReauthRequired}
          />
        </div>
      )}

      <ReauthDialog
        open={reauthOpen}
        isId={isId}
        onClose={() => {
          pendingRetryRef.current = null;
          setReauthOpen(false);
        }}
        onVerified={(ttl) => void handleReauthVerified(ttl)}
      />
    </div>
  );
}
