"use client";

import type { FormEvent } from "react";
import { useTranslations } from "next-intl";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import type messages from "@/messages/en.json";
import css from "./teams-studio.module.css";

type TeamsCopy = typeof messages.teams;

export function TeamSetupPanels({
  copy,
  mode,
  error,
  onClose,
  name,
  description,
  acceptToken,
  busy,
  onNameChange,
  onDescriptionChange,
  onAcceptTokenChange,
  onCreateTeam,
  onAccept,
}: {
  copy: TeamsCopy;
  mode: "create" | "accept" | null;
  error: string | null;
  onClose: () => void;
  name: string;
  description: string;
  acceptToken: string;
  busy: boolean;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onAcceptTokenChange: (value: string) => void;
  onCreateTeam: (event: FormEvent<HTMLFormElement>) => void;
  onAccept: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const t = useTranslations("dialogs");
  const creating = mode === "create";
  return (
    <StudioActionDialog
      open={mode !== null}
      onClose={onClose}
      busy={busy}
      title={creating ? copy.createTitle : copy.acceptTitle}
      description={creating ? copy.createHint : copy.acceptHint}
    >
      <form className={css.dialogForm} onSubmit={creating ? onCreateTeam : onAccept}>
        {creating ? <>
          <label className={css.field}>
            <FieldCaption required>{copy.nameLabel}</FieldCaption>
            <input placeholder={copy.namePlaceholder} value={name} onChange={(event) => onNameChange(event.target.value)} required minLength={2} maxLength={100} disabled={busy} />
          </label>
          <label className={css.field}>
            <FieldCaption>{copy.descriptionLabel}</FieldCaption>
            <input placeholder={copy.descriptionPlaceholder} value={description} onChange={(event) => onDescriptionChange(event.target.value)} maxLength={500} disabled={busy} />
          </label>
        </> : (
          <label className={css.field}>
            <FieldCaption required>{copy.tokenLabel}</FieldCaption>
            <input placeholder={copy.tokenPlaceholder} value={acceptToken} onChange={(event) => onAcceptTokenChange(event.target.value)} required disabled={busy} />
          </label>
        )}
        {error && <p className={dialogStyles.error} role="alert">{error}</p>}
        <div className={dialogStyles.actions}>
          <button type="button" className={css.secondaryButton} disabled={busy} onClick={onClose}>{t("cancel")}</button>
          <button type="submit" className={css.primaryButton} disabled={busy || !(creating ? name.trim() : acceptToken.trim())}>
            <Icon name={creating ? "plus" : "link"} size={16} />
            {busy ? t("working") : creating ? copy.createButton : copy.acceptButton}
          </button>
        </div>
      </form>
    </StudioActionDialog>
  );
}
