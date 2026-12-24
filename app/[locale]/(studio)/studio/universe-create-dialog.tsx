"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { UniverseForm, type AvailableTemplates } from "./universe-form";

export function UniverseCreateDialog({ open, copy, folderId, template, templateId, presetName, templates, onClose, onCreated }: {
  open: boolean;
  copy: typeof messages.studio;
  folderId?: string;
  template?: "verdant";
  templateId?: string;
  presetName?: string;
  templates?: AvailableTemplates;
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const locale = useLocale();
  const navigation = useRouter();
  const hub = useTranslations("hub");
  const cancel = useTranslations("dialogs");

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);

  function created(id: string) {
    dialog.current?.close();
    if (onCreated) onCreated(id);
    else navigation.push(`/${locale}/studio/universes/${id}`);
  }

  if (!open) return null;
  const preset = templateId
    ? { name: presetName, templateId }
    : template
      ? { name: hub("demoTitle"), template }
      : undefined;

  return <WorkspaceDialog ref={dialog} wide title={copy.new} busy={busy} onClose={onClose}>
    {template && !templateId && <Image className={`${styles.assetImage} ${styles.section}`} src="/marketing/landing/shot-s02.webp"
      width={720} height={405} alt="" />}
    <UniverseForm
      key={templateId ?? template ?? "blank"}
      copy={copy}
      defaultLanguage={locale}
      destination={`/${locale}/studio/universes`}
      folderId={folderId}
      layout="dialog"
      preset={preset}
      templates={templates}
      onCreated={created}
      onBusyChange={setBusy}
      actions={<button className={styles.secondary} disabled={busy} onClick={() => dialog.current?.close()} type="button">
        {cancel("cancel")}
      </button>}
    />
  </WorkspaceDialog>;
}
