"use client";

import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";

export function ShareToolkit({
  url,
  title,
  copyLabel,
  copiedLabel,
  shareLabel,
}: {
  url: string;
  title: string;
  copyLabel: string;
  copiedLabel: string;
  shareLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      notifySuccess(copiedLabel);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  }

  async function nativeShare() {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        // User cancelled
      }
    }
    await copyLink();
  }

  const encodedUrl = encodeURIComponent(url);
  const encodedText = encodeURIComponent(title);
  const btnStyle = {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.35rem",
    padding: "0.42rem 0.72rem",
    borderRadius: "999px",
    border: "1px solid rgba(223, 190, 120, 0.28)",
    background: "rgba(16, 37, 31, 0.7)",
    color: "#F1EFE7",
    fontSize: "0.8rem",
    fontWeight: 600,
    cursor: "pointer",
    textDecoration: "none",
  } as const;

  return (
    <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
      <button type="button" style={btnStyle} onClick={() => void copyLink()}>
        <Icon name={copied ? "check" : "link"} size={13} />
        <span>{copied ? copiedLabel : copyLabel}</span>
      </button>
      <button type="button" style={btnStyle} onClick={() => void nativeShare()}>
        <Icon name="globe" size={13} />
        <span>{shareLabel}</span>
      </button>
      <a
        style={btnStyle}
        href={`https://twitter.com/intent/tweet?text=${encodedText}&url=${encodedUrl}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        X
      </a>
      <a
        style={btnStyle}
        href={`https://wa.me/?text=${encodedText}%20${encodedUrl}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        WhatsApp
      </a>
      <a
        style={btnStyle}
        href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        LinkedIn
      </a>
    </div>
  );
}
