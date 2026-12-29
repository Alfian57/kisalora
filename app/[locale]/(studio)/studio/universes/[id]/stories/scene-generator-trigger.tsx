"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { SceneGeneratorPanel, type SceneGeneratorProps } from "../ai/scene-generator-panel";
import css from "../production.module.css";

export function SceneGeneratorTrigger(props: SceneGeneratorProps) {
  const t = useTranslations("aiStudio");
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className={css.btn} onClick={() => setOpen(true)}>
        <Icon name="sparkles" size={15} />{t("generateSceneAi")}
      </button>
      <StudioActionDialog
        open={open}
        wide
        title={t("scene.heading")}
        description={t("scene.description")}
        onClose={() => setOpen(false)}
      >
        <div style={{ marginTop: 10 }}>
          <SceneGeneratorPanel
            {...props}
            inDialog
            onCommitted={(res) => {
              props.onCommitted?.(res);
            }}
          />
        </div>
      </StudioActionDialog>
    </>
  );
}
