"use client";

import { useCallback, useRef, useState } from "react";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import type { AdminAiProvidersOverview } from "@/modules/admin/ai-providers";
import type { ActiveAiProvider } from "@/modules/generation/model-registry";
import { AdminHeading, AdminStatus } from "../admin-ui";
import styles from "../admin.module.css";
import { ProviderBillingCard } from "./provider-billing-card";
import { ProviderCredentialsCard } from "./provider-credentials-card";
import { ProviderSettingsCard } from "./provider-settings-card";
import { ReauthDialog } from "./reauth-dialog";

const PROVIDER_TABS: readonly ActiveAiProvider[] = ["elevenlabs", "vertex", "alibaba"];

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

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={title}
        description={description}
        action={(
          <div className={styles.statusGroup}>
            <AdminStatus tone={overview.generationMode === "live" ? "success" : "warning"}>
              Media: {overview.generationMode}
            </AdminStatus>
            <AdminStatus tone={overview.llmMode === "live" ? "success" : "warning"}>
              LLM: {overview.llmMode}
            </AdminStatus>
            <button
              type="button"
              className={overview.reauth.verified ? workspace.secondary : workspace.primary}
              onClick={() => {
                pendingRetryRef.current = null;
                setReauthOpen(true);
              }}
            >
              <Icon name="lock" size={14} />
              {overview.reauth.verified
                ? (isId ? "Sesi Sensitif Terbuka" : "Sensitive Controls Unlocked")
                : (isId ? "Buka Akses Sensitif" : "Unlock Sensitive Controls")}
            </button>
          </div>
        )}
      />

      <div className={styles.reviewTabs} role="tablist" aria-label={title}>
        {overview.providers.map((item) => {
          const selected = item.provider === activeTab;
          const activeKeyCount = item.keys.filter((k) => k.enabled).length;
          return (
            <button
              key={item.provider}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => pushLocal({ provider: item.provider === "elevenlabs" ? null : item.provider })}
            >
              <span>{item.displayName}</span>
              <span className={styles.reviewTabCount}>
                {item.config.enabled ? "ON" : "OFF"} · {activeKeyCount} {isId ? "kunci" : "keys"}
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
