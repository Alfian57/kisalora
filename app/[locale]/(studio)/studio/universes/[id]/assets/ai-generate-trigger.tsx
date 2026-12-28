"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import type { PlanLimits } from "@/modules/plans/catalog";
import { AiPromptDialog } from "../ai/ai-prompt-drawer";
import css from "../production.module.css";

export function AssetsAiTrigger({
  universeId,
  path,
  planCode,
  limits,
  provider,
  editable,
  images,
}: {
  universeId: string;
  path: string;
  planCode: string;
  limits: PlanLimits;
  provider: "mock" | "elevenlabs";
  editable: boolean;
  images: Array<{ id: string; title: string }>;
}) {
  const t = useTranslations("aiStudio");
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className={css.primary} onClick={() => setOpen(true)}>
        <Icon name="sparkles" size={15} />{t("generateMedia")}
      </button>
      <AiPromptDialog
        open={open}
        title={t("drawer.mediaTitle")}
        onClose={() => setOpen(false)}
        universeId={universeId}
        path={path}
        planCode={planCode}
        limits={limits}
        provider={provider}
        editable={editable}
        images={images}
        feature="general"
      />
    </>
  );
}
