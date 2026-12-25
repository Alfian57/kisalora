"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";
import type { ActivePromoOffer } from "@/modules/billing/vouchers";
import css from "./billing.module.css";

function formatOfferHeadline(offer: ActivePromoOffer, isId: boolean) {
  if ((offer.discountType === "percentage" || offer.discountType === "percentage_capped") && offer.percentBps !== null) {
    const pct = Math.round(offer.percentBps / 100);
    if (offer.maxDiscountCents) {
      const cap = (offer.maxDiscountCents / 100).toFixed(2);
      return isId ? `Diskon ${pct}% hingga $${cap}` : `${pct}% off up to $${cap}`;
    }
    return isId ? `Diskon ${pct}%` : `${pct}% off`;
  }
  if (offer.discountType === "fixed" && offer.fixedAmountCents !== null) {
    const amt = (offer.fixedAmountCents / 100).toFixed(2);
    return isId ? `Potongan $${amt}` : `$${amt} off`;
  }
  return offer.name;
}

export function PromoFab({ locale, promo }: { locale: string; promo: ActivePromoOffer }) {
  const isId = locale === "id";
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const popoverId = useId();
  const tooltipId = useId();
  const fabRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        fabRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  async function copyCode() {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(promo.code);
      setCopied(true);
      notifySuccess(
        isId
          ? `Kode ${promo.code} disalin. Tempelkan di kolom voucher paket pilihanmu.`
          : `${promo.code} copied. Paste it into the voucher field on any plan.`,
      );
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const launcherLabel = open
    ? isId
      ? "Tutup promo khusus"
      : "Close special offer"
    : isId
      ? `Buka promo khusus ${promo.code}`
      : `Open special offer ${promo.code}`;

  const tooltipText = isId
    ? `Promo khusus · ${promo.code}`
    : `Special offer · ${promo.code}`;

  const scopeNote = promo.appliesTo === "subscription"
    ? (isId ? "Gunakan kode di bawah ini pada langganan paket." : "Apply the code below on any subscription plan.")
    : promo.appliesTo === "topup"
      ? (isId ? "Gunakan kode di bawah ini pada top-up kredit." : "Apply the code below on any credit top-up.")
      : (isId
        ? "Gunakan kode di bawah ini pada langganan paket maupun top-up kredit."
        : "Apply the code below on any subscription plan or credit top-up.");

  return (
    <div className={css.promoFabRoot}>
      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={isId ? "Penawaran promo khusus" : "Exclusive promo offer"}
          className={css.promoPopover}
        >
          <div className={css.promoPopoverHead}>
            <span className={css.promoPopoverEyebrow}>
              <Icon name="star" size={12} />
              <span>{isId ? "Khusus untukmu" : "Exclusive for you"}</span>
            </span>
            <button
              type="button"
              className={css.promoCloseBtn}
              aria-label={isId ? "Tutup penawaran promo" : "Close promo offer"}
              onClick={() => {
                setOpen(false);
                fabRef.current?.focus();
              }}
            >
              <Icon name="close" size={14} />
            </button>
          </div>

          <div className={css.promoPopoverBody}>
            <strong>{formatOfferHeadline(promo, isId)}</strong>
            <p>{promo.description || scopeNote}</p>
          </div>

          <div className={css.promoCodeBox}>
            <code className={css.promoCodeValue}>{promo.code}</code>
            <button
              type="button"
              className={css.promoCopyBtn}
              onClick={copyCode}
            >
              <Icon name={copied ? "check" : "copy"} size={13} />
              <span>
                {copied
                  ? isId ? "Tersalin" : "Copied"
                  : isId ? "Salin kode" : "Copy code"}
              </span>
            </button>
          </div>
        </div>
      )}

      <div className={css.promoFabWrap} data-open={open ? "true" : "false"}>
        <button
          ref={fabRef}
          type="button"
          className={css.promoFab}
          aria-label={launcherLabel}
          aria-expanded={open}
          aria-controls={popoverId}
          aria-describedby={!open ? tooltipId : undefined}
          onClick={() => setOpen((prev) => !prev)}
        >
          <Icon name={open ? "close" : "tag"} size={20} />
        </button>
        {!open && (
          <span id={tooltipId} role="tooltip" className={css.promoTooltip}>
            {tooltipText}
          </span>
        )}
      </div>
    </div>
  );
}
