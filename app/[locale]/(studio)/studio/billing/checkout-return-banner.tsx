"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../studio-actions";
import css from "./billing.module.css";

const syncResponseSchema = z.object({
  data: z.object({
    intent: z.object({
      id: z.string(),
      status: z.enum(["PENDING", "PAID", "CANCELLED", "REFUNDED"]),
    }),
    reconciled: z.boolean(),
    remoteStatus: z.string().nullable(),
  }),
});

export function CheckoutReturnBanner({
  copy,
  locale,
  outcome,
  intentId,
}: {
  copy: typeof messages.billing;
  locale: string;
  outcome: "complete" | "cancel";
  intentId: string | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<"checking" | "pending" | "confirmed" | "cancelled" | "failed">(
    outcome === "complete" && intentId ? "checking" : outcome === "cancel" ? "cancelled" : "pending",
  );
  const [busy, setBusy] = useState(false);

  const syncOnce = useCallback(async (id: string) => {
    const response = await fetch(`/api/v1/billing/checkout/${id}/sync`, { method: "POST" });
    if (!response.ok) return null;
    const parsed = syncResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.data : null;
  }, []);

  useEffect(() => {
    if (outcome !== "complete" || !intentId) return;
    let cancelled = false;
    const delays = [1_500, 2_500, 4_000, 6_000, 8_000];

    async function poll() {
      for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (cancelled) return;
        const result = await syncOnce(intentId!);
        if (cancelled) return;
        if (result?.intent.status === "PAID") {
          setStatus("confirmed");
          notifySuccess(copy.checkoutReturnConfirmed);
          router.replace(`/${locale}/studio/billing`);
          router.refresh();
          return;
        }
        if (result?.intent.status === "CANCELLED") {
          setStatus("cancelled");
          router.refresh();
          return;
        }
        if (result?.remoteStatus === "failed") {
          setStatus("failed");
          router.refresh();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
      if (!cancelled) setStatus("pending");
    }

    void poll();
    return () => {
      cancelled = true;
    };
  }, [copy.checkoutReturnConfirmed, intentId, locale, outcome, router, syncOnce]);

  const performSync = useCallback(async (id: string) => {
    const result = await syncOnce(id);
    if (result?.intent.status === "PAID") {
      setStatus("confirmed");
      notifySuccess(copy.checkoutReturnConfirmed);
      router.replace(`/${locale}/studio/billing`);
      router.refresh();
    } else if (result?.intent.status === "CANCELLED") {
      setStatus("cancelled");
      router.refresh();
    } else if (result?.remoteStatus === "failed") {
      setStatus("failed");
      router.refresh();
    } else {
      setStatus("pending");
    }
  }, [copy.checkoutReturnConfirmed, locale, router, syncOnce]);

  async function manualSync() {
    if (!intentId || busy) return;
    setBusy(true);
    try {
      await performSync(intentId);
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function cancelPending() {
    if (!intentId || busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/billing/checkout/${intentId}/cancel`, { method: "POST" });
      if (!response.ok) {
        const code = await requestError(response);
        if (code === "CHECKOUT_ALREADY_PAID") {
          notifySuccess(copy.checkoutAlreadyPaid);
          await performSync(intentId);
          return;
        }
        notifyError(code === "CHECKOUT_PROCESSING" ? copy.checkoutProcessing : copy.failed);
        return;
      }
      notifySuccess(copy.updated);
      router.replace(`/${locale}/studio/billing`);
      router.refresh();
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  const message =
    status === "checking"
      ? copy.checkoutReturnChecking
      : status === "confirmed"
        ? copy.checkoutReturnConfirmed
        : status === "failed"
          ? copy.checkoutReturnFailed
          : status === "cancelled"
            ? copy.checkoutReturnCancelled
            : copy.checkoutReturnPending;

  const bannerTone = status === "confirmed" ? "active" : status === "failed" ? "danger" : undefined;

  return (
    <div className={css.banner} data-tone={bannerTone} role="status">
      <span className={css.bannerCopy}>
        <Icon name={status === "confirmed" ? "check" : status === "failed" ? "warning" : "clock"} size={16} />
        <span>{message}</span>
      </span>
      {intentId && status !== "confirmed" && (
        <div className={css.manageActions}>
          {outcome === "complete" && status !== "failed" && (
            <button
              className={styles.secondary}
              disabled={busy || status === "checking"}
              onClick={() => void manualSync()}
              type="button"
            >
              {busy || status === "checking" ? copy.working : copy.checkPaymentStatus}
            </button>
          )}
          {(outcome === "cancel" || status === "failed" || status === "pending") && (
            <Link className={styles.secondary} href={`/${locale}/studio/billing/checkout/${intentId}`}>
              {copy.details}
            </Link>
          )}
          {(outcome === "cancel" || status === "failed") && (
            <button
              className={styles.danger}
              disabled={busy}
              onClick={() => void cancelPending()}
              type="button"
            >
              {busy ? copy.working : copy.cancelPendingOrder}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
