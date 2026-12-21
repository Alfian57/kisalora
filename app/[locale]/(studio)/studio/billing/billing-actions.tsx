"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { checkoutInput } from "@/modules/billing/contracts";
import { ConfirmationButton } from "@/app/confirmation-button";
import { requestError } from "../studio-actions";

const checkoutRedirect = z.object({ data: z.object({ checkoutUrl: z.string().min(1).max(2048) }) });

export function CheckoutButton({ copy, locale, input, label }: {
  copy: typeof messages.billing;
  locale: string;
  input: z.infer<typeof checkoutInput>;
  label: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);

  async function startCheckout() {
    setBusy(true);
    key.current ??= crypto.randomUUID();
    try {
      const response = await fetch("/api/v1/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json", "Idempotency-Key": key.current, "x-kisalora-locale": locale,
        },
        body: JSON.stringify(input),
      });
      if (!response.ok) {
        const code = await requestError(response);
        notifyError(code === "BILLING_REVIEW" ? copy.underReview : copy.failed);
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

  return (
    <div>
      <button className={styles.primary} disabled={busy} onClick={startCheckout} type="button">
        {busy ? copy.working : label}
      </button>
    </div>
  );
}

export function BillingAction({ copy, label, path, body, confirmation, portalLocale }: {
  copy: typeof messages.billing;
  label: string;
  path: string;
  body?: { code: string } | { periodEnd: string } | { action: "confirm" | "cancel" | "refund" };
  confirmation?: { message: string; subject?: string; destructive?: boolean };
  portalLocale?: "en" | "id";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function act() {
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : portalLocale ? { "x-kisalora-locale": portalLocale } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) {
        const code = await requestError(response);
        return code === "BILLING_REVIEW" ? copy.underReview : copy.failed;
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

  return (
    <div>
      {confirmation ? (
        <ConfirmationButton className={styles.secondary} label={label} {...confirmation} onConfirm={act} />
      ) : (
        <button className={styles.secondary} disabled={busy} onClick={run} type="button">
          {busy ? copy.working : label}
        </button>
      )}
    </div>
  );
}
