"use client";

import { useState } from "react";
import styles from "./error-screen.module.css";

export function ErrorDigestChip({
  digest,
  label,
  copyLabel,
  copiedLabel,
}: {
  digest: string;
  label: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(digest);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className={styles.digestBar}>
      <div>
        <span className={styles.digestLabel}>{label}:</span>
        <code className={styles.digestValue}>{digest}</code>
      </div>
      <button className={styles.copyBtn} onClick={handleCopy} type="button">
        {copied ? copiedLabel : copyLabel}
      </button>
    </div>
  );
}

export function ErrorRetryButton({
  label,
  onRetry,
}: {
  label: string;
  onRetry: () => void;
}) {
  return (
    <button className={styles.primaryAction} onClick={onRetry} type="button">
      <span>{label}</span>
      <span aria-hidden="true">↻</span>
    </button>
  );
}
