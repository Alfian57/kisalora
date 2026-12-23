"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { SceneGeneratorPanel, type SceneGeneratorProps } from "../ai/scene-generator-panel";
import css from "../production.module.css";

export function SceneGeneratorTrigger(props: SceneGeneratorProps) {
  const t = useTranslations("aiStudio");
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <>
      <button type="button" className={css.primary} onClick={() => setOpen(true)}>
        <Icon name="sparkles" size={15} />{t("generateSceneAi")}
      </button>
      <WorkspaceDialog
        ref={dialogRef}
        wide
        title={t("scene.heading")}
        onClose={() => setOpen(false)}
        headerAction={
          <button type="button" className={css.btn} onClick={() => setOpen(false)} aria-label="Close">
            <Icon name="close" size={15} />
          </button>
        }
      >
        <div style={{ marginTop: 10 }}>
          <SceneGeneratorPanel
            {...props}
            onCommitted={(res) => {
              props.onCommitted?.(res);
            }}
          />
        </div>
      </WorkspaceDialog>
    </>
  );
}
