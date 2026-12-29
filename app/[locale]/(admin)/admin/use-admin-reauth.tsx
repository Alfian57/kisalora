"use client";

import { useState } from "react";
import { AdminApiError } from "./admin-api";
import { ReauthDialog } from "./ai-providers/reauth-dialog";

/**
 * Shared step-up re-authentication helper for high-risk financial admin mutations.
 * Catches `ADMIN_REAUTH_REQUIRED`, prompts `<ReauthDialog>`, and retries the action once unlocked.
 */
export function useAdminReauth(isId: boolean, description?: string) {
  const [pendingAction, setPendingAction] = useState<(() => Promise<void>) | null>(null);

  async function runWithReauth(action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") {
        setPendingAction(() => action);
        return false;
      }
      throw err;
    }
  }

  function handleReauthError(err: unknown, retry: () => Promise<void>): boolean {
    if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") {
      setPendingAction(() => retry);
      return true;
    }
    return false;
  }

  const reauthDialog = pendingAction ? (
    <ReauthDialog
      open
      isId={isId}
      description={
        description
        ?? (isId
          ? "Mutasi finansial admin (kredit, voucher, paket, top-up, dan review billing) memerlukan verifikasi ulang kata sandi admin (berlaku 15 menit)."
          : "High-risk financial admin mutations (credits, vouchers, plans, top-ups, and billing reviews) require admin password re-authentication (valid for 15 minutes).")
      }
      onClose={() => setPendingAction(null)}
      onVerified={() => {
        const retry = pendingAction;
        setPendingAction(null);
        void retry();
      }}
    />
  ) : null;

  return { runWithReauth, handleReauthError, reauthDialog };
}
