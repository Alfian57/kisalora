"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";
import {
  aiPlanFeatureKeys,
  productionPlanFeatureKeys,
  type PlanFeatureKey,
  type PlanLimits,
} from "@/modules/plans/catalog";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import { adminRequest } from "./admin-api";
import type { AdminPlanVersion } from "./admin-types";
import { useAdminReauth } from "./use-admin-reauth";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;

const featureGroups: ReadonlyArray<{ labelKey: "planAiGroup" | "planProductionGroup"; keys: readonly PlanFeatureKey[] }> = [
  { labelKey: "planAiGroup", keys: aiPlanFeatureKeys },
  { labelKey: "planProductionGroup", keys: productionPlanFeatureKeys },
];

export function PlanFeatureMatrix({ plans, copy }: { plans: AdminPlanVersion[]; copy: Copy }) {
  const router = useRouter();
  const isId = useParams()?.locale === "id";
  const { handleReauthError, reauthDialog } = useAdminReauth(isId);
  const [drafts, setDrafts] = useState<Record<string, PlanLimits>>(() =>
    Object.fromEntries(plans.map((plan) => [plan.id, plan.limits])),
  );
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function toggle(plan: AdminPlanVersion, key: PlanFeatureKey, checked: boolean) {
    setError("");
    setDrafts((prev) => {
      const current = prev[plan.id] ?? plan.limits;
      const next: PlanLimits = { ...current, [key]: checked };
      if (key === "sequencer" && !checked && next.renders !== 0) {
        next.renders = 0;
        next.maxRenderSeconds = 0;
        next.maxRenderHeight = 0;
      }
      return { ...prev, [plan.id]: next };
    });
    setDirtyIds((prev) => {
      const next = new Set(prev);
      next.add(plan.id);
      return next;
    });
  }

  async function saveAll() {
    if (busy || dirtyIds.size === 0) return;
    setBusy(true);
    setError("");
    try {
      const targetIds = Array.from(dirtyIds);
      for (const planId of targetIds) {
        const limits = drafts[planId];
        if (!limits) continue;
        await adminRequest(
          `/api/v1/admin/plans/${planId}/features`,
          { method: "PATCH", body: JSON.stringify({ limits }) },
          z.object({ id: z.uuid() }),
        );
      }
      setDirtyIds(new Set());
      notifySuccess(copy.featureMatrixSaved);
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, saveAll)) return;
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  if (!plans.length) return null;

  return (
    <section aria-labelledby="admin-feature-matrix" className={`${workspace.panel} ${styles.matrixPanel}`}>
      <header className={styles.matrixHeader}>
        <div className={styles.matrixIntro}>
          <h2 id="admin-feature-matrix" className={styles.sectionTitle}>{copy.featureMatrixTitle}</h2>
          <p className={styles.cardSubtext}>{copy.featureMatrixDescription}</p>
        </div>
        <div className={styles.matrixActions}>
          {dirtyIds.size > 0 && (
            <span className={styles.status}>
              {copy.featureMatrixDirty.replace("{count}", String(dirtyIds.size))}
            </span>
          )}
          <button
            type="button"
            className={workspace.primary}
            disabled={busy || dirtyIds.size === 0}
            onClick={saveAll}
          >
            <Icon name="save" size={16} />
            {busy ? copy.working : copy.featureMatrixSaveAll}
          </button>
        </div>
      </header>

      {error && <p className={styles.error} role="alert">{error}</p>}

      <div className={styles.matrixScroll} role="region" aria-label={copy.featureMatrixTitle} tabIndex={0}>
        <table className={styles.matrixTable}>
          <thead>
            <tr>
              <th scope="col">{copy.featureCol}</th>
              {plans.map((plan) => (
                <th key={plan.id} scope="col" className={styles.matrixPlanCol}>
                  <span>{plan.code}</span>
                  <small>v{plan.version}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {featureGroups.map((group) => (
              <GroupRows
                key={group.labelKey}
                label={copy[group.labelKey]}
                keys={group.keys}
                plans={plans}
                drafts={drafts}
                copy={copy}
                busy={busy}
                onToggle={toggle}
              />
            ))}
          </tbody>
        </table>
      </div>
      {reauthDialog}
    </section>
  );
}

function GroupRows({
  label, keys, plans, drafts, copy, busy, onToggle,
}: {
  label: string;
  keys: readonly PlanFeatureKey[];
  plans: AdminPlanVersion[];
  drafts: Record<string, PlanLimits>;
  copy: Copy;
  busy: boolean;
  onToggle: (plan: AdminPlanVersion, key: PlanFeatureKey, checked: boolean) => void;
}) {
  return (
    <>
      <tr className={styles.matrixGroupRow}>
        <th colSpan={plans.length + 1} scope="colgroup">{label}</th>
      </tr>
      {keys.map((key) => (
        <tr key={key}>
          <th scope="row" className={styles.matrixFeatureCell}>{copy.planLimits[key]}</th>
          {plans.map((plan) => {
            const current = drafts[plan.id] ?? plan.limits;
            const checked = Boolean(current[key]);
            return (
              <td key={plan.id} className={styles.matrixToggleCell}>
                <label className={styles.matrixSwitch}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    aria-label={`${plan.code} · ${copy.planLimits[key]}`}
                    onChange={(event) => onToggle(plan, key, event.target.checked)}
                  />
                  <span className={styles.matrixSwitchTrack} aria-hidden="true" />
                </label>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
