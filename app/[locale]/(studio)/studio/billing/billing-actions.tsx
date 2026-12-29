"use client";

import { FieldCaption } from "@/app/form-fields";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { checkoutInput } from "@/modules/billing/contracts";
import { ConfirmationButton } from "@/app/confirmation-button";
import { requestError } from "../studio-actions";
import css from "./billing.module.css";

const checkoutRedirect = z.object({ data: z.object({ checkoutUrl: z.string().min(1).max(2048) }) });
const voucherPreviewSchema = z.object({
  data: z.object({
    code: z.string(),
    name: z.string(),
    originalPriceCents: z.number(),
    discountCents: z.number(),
    finalPriceCents: z.number(),
  }),
});

export function CheckoutButton({ copy, locale, input, label, variant = "primary" }: {
  copy: typeof messages.billing;
  locale: string;
  input: z.infer<typeof checkoutInput>;
  label: string;
  variant?: "primary" | "secondary";
}) {
  const voucherId = useId();
  const isId = locale === "id";
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [checkingVoucher, setCheckingVoucher] = useState(false);
  const [voucherCode, setVoucherCode] = useState("");
  const [preview, setPreview] = useState<z.infer<typeof voucherPreviewSchema>["data"] | null>(null);
  const [voucherError, setVoucherError] = useState("");
  const key = useRef<string | null>(null);

  function voucherErrorMessage(code: string | null) {
    switch (code) {
      case "VOUCHER_UNAVAILABLE_FOR_PROVIDER":
        return copy.voucherUnavailableForProvider;
      case "VOUCHER_NOT_FOUND":
        return copy.voucherNotFound;
      case "VOUCHER_INACTIVE":
        return copy.voucherInactive;
      case "VOUCHER_NOT_STARTED":
        return copy.voucherNotStarted;
      case "VOUCHER_EXPIRED":
        return copy.voucherExpired;
      case "VOUCHER_MIN_AMOUNT":
        return copy.voucherMinAmount;
      case "VOUCHER_NOT_APPLICABLE":
        return copy.voucherNotApplicable;
      case "VOUCHER_USAGE_EXCEEDED":
        return copy.voucherUsageExceeded;
      case "VOUCHER_USER_LIMIT_EXCEEDED":
        return copy.voucherUserLimitExceeded;
      default:
        return isId ? "Kode voucher tidak berlaku atau sudah kedaluwarsa." : "Voucher code is invalid or expired.";
    }
  }

  async function applyVoucher() {
    const trimmed = voucherCode.trim().toUpperCase();
    if (!trimmed || busy || checkingVoucher) return;
    setCheckingVoucher(true);
    setVoucherError("");
    setPreview(null);
    try {
      const response = await fetch("/api/v1/billing/vouchers/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: trimmed,
          kind: input.kind,
          itemCode: input.code,
          ...(input.kind === "subscription" && input.interval ? { interval: input.interval } : {}),
        }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setVoucherError(voucherErrorMessage(code));
        return;
      }
      const parsed = voucherPreviewSchema.parse(await response.json());
      setPreview(parsed.data);
      setVoucherCode(parsed.data.code);
      key.current = null;
    } catch {
      setVoucherError(isId ? "Gagal memeriksa voucher." : "Failed to verify voucher.");
    } finally {
      setCheckingVoucher(false);
    }
  }

  async function startCheckout() {
    if (busy || checkingVoucher || (voucherCode.trim() && !preview)) return;
    setBusy(true);
    key.current ??= crypto.randomUUID();
    try {
      const response = await fetch("/api/v1/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key.current,
          "x-kisalora-locale": locale,
        },
        body: JSON.stringify({
          ...input,
          ...(preview ? { voucherCode: preview.code } : {}),
        }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        key.current = null;
        notifyError(
          code === "BILLING_REVIEW"
            ? copy.underReview
            : code === "SUBSCRIPTION_CHECKOUT_PENDING"
              ? copy.pendingCheckoutExists
              : code === "VOUCHER_UNAVAILABLE_FOR_PROVIDER"
                ? copy.voucherUnavailableForProvider
                : copy.failed,
        );
        return;
      }
      const { data } = checkoutRedirect.parse(await response.json());
      if (/^\/(?:en|id)\/studio\/billing\/checkout\/[0-9a-f-]+$/.test(data.checkoutUrl)) {
        router.push(data.checkoutUrl);
      } else {
        const checkoutUrl = new URL(data.checkoutUrl);
        if (checkoutUrl.protocol !== "https:" || !checkoutUrl.hostname.endsWith(".dodopayments.com")) {
          throw new Error("Unexpected checkout provider URL.");
        }
        window.location.assign(checkoutUrl);
      }
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  const actionClass = variant === "primary" ? styles.primary : styles.secondary;

  return (
    <div className={css.checkoutControl}>
      <div className={css.voucherBlock}>
        <label className={css.voucherLabel} htmlFor={voucherId}>
          <FieldCaption>{isId ? "Kode voucher" : "Voucher code"}</FieldCaption>
        </label>
        <div className={css.voucherRow}>
          <input
            id={voucherId}
            type="text"
            className={css.voucherInput}
            aria-label={isId ? "Kode voucher" : "Voucher code"}
            placeholder="KISALORA10"
            maxLength={32}
            disabled={busy || checkingVoucher}
            value={voucherCode}
            onChange={(e) => {
              setVoucherCode(e.target.value.toUpperCase());
              if (preview) {
                setPreview(null);
                key.current = null;
              }
              setVoucherError("");
            }}
          />
          <button
            type="button"
            className={css.voucherApply}
            disabled={busy || checkingVoucher || voucherCode.trim().length < 3}
            onClick={applyVoucher}
          >
            {checkingVoucher ? copy.working : isId ? "Pakai" : "Apply"}
          </button>
        </div>
        {voucherError && <p className={css.voucherError} role="alert">{voucherError}</p>}
        {preview && (
          <div className={css.voucherPreview} role="status">
            <span>
              <s>${(preview.originalPriceCents / 100).toFixed(2)}</s>{" "}
              <strong>${(preview.finalPriceCents / 100).toFixed(2)}</strong>
            </span>
            <span>{isId ? "hemat" : "save"} ${(preview.discountCents / 100).toFixed(2)}</span>
          </div>
        )}
      </div>
      <button
        className={`${actionClass} ${css.fullWidthAction}`}
        disabled={busy || checkingVoucher || Boolean(voucherCode.trim() && !preview)}
        onClick={startCheckout}
        type="button"
      >
        {busy ? copy.working : label}
      </button>
    </div>
  );
}

export function BillingAction({
  copy,
  label,
  path,
  body,
  confirmation,
  portalLocale,
  variant = "secondary",
  fullWidth = false,
}: {
  copy: typeof messages.billing;
  label: string;
  path: string;
  body?: { code: string; interval?: "month" | "year" } | { periodEnd: string } | { action: "confirm" | "cancel" | "refund"; paymentMethodConfirmed?: boolean };
  confirmation?: { message: string; subject?: string; destructive?: boolean };
  portalLocale?: "en" | "id";
  variant?: "primary" | "secondary" | "danger";
  fullWidth?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const buttonClass = [
    variant === "primary" ? styles.primary : variant === "danger" ? styles.danger : styles.secondary,
    fullWidth ? css.fullWidthAction : "",
  ].filter(Boolean).join(" ");

  async function act() {
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: body
          ? { "Content-Type": "application/json" }
          : portalLocale
            ? { "x-kisalora-locale": portalLocale }
            : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) {
        const code = await requestError(response);
        if (code === "BILLING_REVIEW") return copy.underReview;
        if (code === "CHECKOUT_ALREADY_PAID") {
          router.refresh();
          return copy.checkoutAlreadyPaid;
        }
        if (code === "CHECKOUT_PROCESSING") return copy.checkoutProcessing;
        return copy.failed;
      }
      if (portalLocale) {
        const { data } = checkoutRedirect.parse(await response.json());
        const portal = new URL(data.checkoutUrl);
        if (portal.protocol !== "https:" || !portal.hostname.endsWith(".dodopayments.com")) throw new Error();
        window.location.assign(portal);
        return;
      }
      notifySuccess(copy.updated);
      router.refresh();
    } catch {
      return copy.failed;
    }
  }

  async function run() {
    setBusy(true);
    const error = await act();
    if (error) notifyError(error);
    setBusy(false);
  }

  if (confirmation) {
    return <ConfirmationButton className={buttonClass} label={label} {...confirmation} onConfirm={act} />;
  }

  return (
    <button className={buttonClass} disabled={busy} onClick={run} type="button">
      {busy ? copy.working : label}
    </button>
  );
}
