"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import type { checkoutInput } from "@/modules/billing/contracts";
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
  const [error, setError] = useState("");
  const key = useRef<string | null>(null);

  async function startCheckout() {
    setBusy(true);
    setError("");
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
        setError(code === "BILLING_REVIEW" ? copy.underReview : copy.failed);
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
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className={styles.primary} disabled={busy} onClick={startCheckout} type="button">
        {busy ? copy.working : label}
      </button>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  );
}

export function BillingAction({ copy, label, path, body, confirmation, portalLocale }: {
  copy: typeof messages.billing;
  label: string;
  path: string;
  body?: { code: string } | { periodEnd: string } | { action: "confirm" | "cancel" | "refund" };
  confirmation?: string;
  portalLocale?: "en" | "id";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function act() {
    if (confirmation && !window.confirm(confirmation)) return;
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : portalLocale ? { "x-kisalora-locale": portalLocale } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(code === "BILLING_REVIEW" ? copy.underReview : copy.failed);
        return;
      }
      if (portalLocale) {
        const { data } = checkoutRedirect.parse(await response.json());
        const portal = new URL(data.checkoutUrl);
        if (portal.protocol !== "https:" || !portal.hostname.endsWith(".dodopayments.com")) throw new Error();
        window.location.assign(portal);
        return;
      }
      setSaved(true);
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className={styles.secondary} disabled={busy} onClick={act} type="button">
        {busy ? copy.working : label}
      </button>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {saved && <p role="status">{copy.updated}</p>}
    </div>
  );
}
