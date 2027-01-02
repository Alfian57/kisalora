"use client";

import { useEffect, useState } from "react";

type StatusModel = {
  code: string;
  kind: string;
  displayName: string;
  credits: number;
  allowedByPlan?: boolean;
  minReferences?: number;
};

type StatusPayload = {
  data?: {
    availableCredits?: number;
    models?: StatusModel[];
  };
};

export type CharacterQuotePreview = {
  modelCode: string;
  modelName: string;
  creditsPerView: number;
  totalCredits: number;
  availableCredits: number;
  remainingCredits: number;
  insufficient: boolean;
};

function pickImageModel(models: StatusModel[], hasReference: boolean): StatusModel | null {
  const eligible = models.filter(
    (m) => m.kind === "image" && m.allowedByPlan !== false && (m.minReferences ?? 0) <= (hasReference ? 1 : 0),
  );
  const priority = hasReference
    ? ["image-wan-standard", "image-reference", "image-nexabot-muse2", "image-nano-banana-3", "image-wan-pro", "image-qwen-text", "image-draft"]
    : ["image-wan-standard", "image-draft", "image-qwen-text", "image-nexabot-muse2", "image-reference", "image-nano-banana-3", "image-wan-pro"];
  for (const code of priority) {
    const found = eligible.find((m) => m.code === code);
    if (found) return found;
  }
  return eligible[0] ?? null;
}

export function useCharacterQuotePreview(
  universeId: string,
  open: boolean,
  count: number,
  hasReference: boolean,
) {
  const activeKey = open && count > 0 ? `${universeId}:${count}:${hasReference ? 1 : 0}` : null;
  const [resolved, setResolved] = useState<{ key: string; preview: CharacterQuotePreview | null } | null>(null);

  useEffect(() => {
    if (!activeKey) return;
    let cancelled = false;
    fetch(`/api/v1/generation/status?universeId=${encodeURIComponent(universeId)}`)
      .then((res) => (res.ok ? (res.json() as Promise<StatusPayload>) : null))
      .then((json) => {
        if (cancelled) return;
        const available = json?.data?.availableCredits;
        const models = json?.data?.models ?? [];
        const picked = pickImageModel(models, hasReference);
        if (typeof available !== "number" || !picked) {
          setResolved({ key: activeKey, preview: null });
          return;
        }
        const total = picked.credits * count;
        setResolved({
          key: activeKey,
          preview: {
            modelCode: picked.code,
            modelName: picked.displayName,
            creditsPerView: picked.credits,
            totalCredits: total,
            availableCredits: available,
            remainingCredits: available - total,
            insufficient: available < total,
          },
        });
      })
      .catch(() => {
        if (!cancelled) setResolved({ key: activeKey, preview: null });
      });
    return () => {
      cancelled = true;
    };
  }, [activeKey, universeId, count, hasReference]);

  const loading = Boolean(activeKey && resolved?.key !== activeKey);
  const preview = activeKey && resolved?.key === activeKey ? resolved.preview : null;
  return { loading, preview };
}
