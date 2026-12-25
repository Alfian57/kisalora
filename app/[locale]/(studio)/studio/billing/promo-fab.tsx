"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";
import css from "./billing.module.css";

const PROMO_CODE = "KISALORA10";

export function PromoFab({ locale }: { locale: string }) {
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
      await navigator.clipboard.writeText(PROMO_CODE);
      setCopied(true);
      notifySuccess(
        isId
          ? `Kode ${PROMO_CODE} disalin. Tempelkan di kolom voucher paket pilihanmu.`
          : `${PROMO_CODE} copied. Paste it into the voucher field on any plan.`,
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
      ? `Buka promo khusus ${PROMO_CODE}`
      : `Open special offer ${PROMO_CODE}`;

  const tooltipText = isId
    ? `Promo khusus · ${PROMO_CODE}`
    : `Special offer · ${PROMO_CODE}`;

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
            <strong>
              {isId ? "Diskon 10% hingga $3.00" : "10% off up to $3.00"}
            </strong>
            <p>
              {isId
                ? "Promo aktif untuk akunmu. Gunakan kode di bawah ini pada langganan paket maupun top-up kredit."
                : "Active offer for your account. Apply the code below on any subscription plan or credit top-up."}
            </p>
          </div>

          <div className={css.promoCodeBox}>
            <code className={css.promoCodeValue}>{PROMO_CODE}</code>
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
