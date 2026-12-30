"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ConfirmationButton } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { Person } from "../reference-data";
import css from "../production.module.css";
import tabCss from "./character-tabs.module.css";

export function CharacterVersionBar({
  person,
  versions,
  editable,
  onSelectVersion,
  onDeletedCharacter,
  onMutated,
}: {
  person: Person;
  versions: Person[];
  editable: boolean;
  onSelectVersion: (versionId: string) => void;
  onDeletedCharacter: () => void;
  onMutated: () => void;
}) {
  const router = useRouter();
  const t = useTranslations("production");
  const d = useTranslations("dialogs");
  const versionSelectId = useId();

  const [busy, setBusy] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameLabel, setRenameLabel] = useState(person.label ?? "");

  const isActive = person.activeVersionId === person.versionId;

  async function setActiveVersion() {
    if (!editable || busy || isActive) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/characters/${encodeURIComponent(person.id)}/active-version`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: person.versionId }),
      });
      if (!res.ok) {
        notifyError(t("versionActionFailed"));
        return;
      }
      notifySuccess(t("versionActivated"));
      onMutated();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function approveDraft() {
    if (!editable || busy || person.approvedAt) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(person.versionId)}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: person.revision }),
      });
      if (!res.ok) {
        notifyError(t("versionActionFailed"));
        return;
      }
      notifySuccess(t("versionApproved"));
      onMutated();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy) return;
    setBusy(true);
    try {
      const slotsRecord: Record<string, string> = {};
      for (const s of person.slots) {
        if (s.slot === "masterSheet" || s.slot === "accessoriesSheet") {
          slotsRecord[s.slot] = s.assetId;
        }
      }
      const res = await fetch(`/api/v1/characters/${encodeURIComponent(person.id)}/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: newLabel.trim(),
          identity: person.identity,
          appearance: person.appearance,
          profile: person.profile,
          imageId: person.imageId,
          slots: Object.keys(slotsRecord).length > 0 ? slotsRecord : undefined,
          activate: true,
        }),
      });
      if (!res.ok) {
        notifyError(t("versionActionFailed"));
        return;
      }
      const json = (await res.json()) as { data?: { versionId?: string } };
      setNewOpen(false);
      setNewLabel("");
      notifySuccess(t("versionCreated"));
      if (json.data?.versionId) onSelectVersion(json.data.versionId);
      onMutated();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(person.versionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: renameLabel.trim() }),
      });
      if (!res.ok) {
        notifyError(t("versionActionFailed"));
        return;
      }
      setRenameOpen(false);
      notifySuccess(t("versionRenamed"));
      onMutated();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteVersion() {
    if (!editable || versions.length <= 1) return t("versionActionFailed");
    const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(person.versionId)}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const json = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
      return json?.error?.code === "CHARACTER_VERSION_IN_USE"
        ? t("characterInUseError")
        : t("versionActionFailed");
    }
    notifySuccess(t("versionDeleted"));
    const fallback = versions.find((v) => v.versionId !== person.versionId);
    if (fallback) onSelectVersion(fallback.versionId);
    onMutated();
    router.refresh();
  }

  async function handleDeleteCharacter() {
    if (!editable) return t("versionActionFailed");
    const res = await fetch(`/api/v1/characters/${encodeURIComponent(person.id)}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const json = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
      return json?.error?.code === "CHARACTER_IN_USE"
        ? t("characterInUseError")
        : t("versionActionFailed");
    }
    notifySuccess(t("characterDeleted"));
    onDeletedCharacter();
    router.refresh();
  }

  return (
    <div className={tabCss.versionBar}>
      <div className={tabCss.versionField}>
        <label htmlFor={versionSelectId} className={tabCss.versionLabel}>
          {t("versionLabel")}
        </label>
        <select
          id={versionSelectId}
          className={tabCss.versionSelect}
          aria-label={t("versionLabel")}
          value={person.versionId}
          disabled={busy}
          onChange={(e) => onSelectVersion(e.target.value)}
        >
          {versions.map((v) => {
            const parts = [`v${v.version}`];
            if (v.label) parts.push(v.label);
            if (v.versionId === v.activeVersionId) parts.push(`(${t("activeVersionBadge")})`);
            if (!v.approvedAt) parts.push(`· ${t("draft")}`);
            return (
              <option key={v.versionId} value={v.versionId}>
                {parts.join(" ")}
              </option>
            );
          })}
        </select>
      </div>

      {editable && (
        <>
          {!isActive && (
            <button type="button" className={css.btn} disabled={busy} onClick={() => void setActiveVersion()}>
              <Icon name="check" size={14} />
              {t("setActiveVersion")}
            </button>
          )}
          {!person.approvedAt && (
            <button type="button" className={css.primary} disabled={busy} onClick={() => void approveDraft()}>
              <Icon name="check" size={14} />
              {t("approveDraftVersion")}
            </button>
          )}
          <button
            type="button"
            className={css.btn}
            disabled={busy}
            onClick={() => {
              setNewLabel("");
              setNewOpen(true);
            }}
          >
            <Icon name="plus" size={14} />
            {t("newVersion")}
          </button>
          <button
            type="button"
            className={css.btn}
            disabled={busy}
            onClick={() => {
              setRenameLabel(person.label ?? "");
              setRenameOpen(true);
            }}
          >
            <Icon name="edit" size={14} />
            {t("renameVersion")}
          </button>
          {versions.length > 1 && (
            <ConfirmationButton
              className={css.btn}
              disabled={busy}
              label={t("deleteVersion")}
              message={t("deleteVersionConfirm")}
              subject={`v${person.version}${person.label ? ` · ${person.label}` : ""}`}
              onConfirm={handleDeleteVersion}
            />
          )}
          <span className={css.grow} />
          <ConfirmationButton
            className={css.btn}
            disabled={busy}
            label={t("deleteCharacter")}
            message={t("deleteCharacterConfirm")}
            subject={person.name}
            onConfirm={handleDeleteCharacter}
          />
        </>
      )}

      <StudioActionDialog
        open={newOpen}
        busy={busy}
        title={t("newVersionTitle")}
        onClose={() => setNewOpen(false)}
      >
        <form className={css.stack} onSubmit={(e) => void handleCreateVersion(e)}>
          <label className={css.stack}>
            <FieldCaption>{t("versionLabelInput")}</FieldCaption>
            <input
              autoFocus
              maxLength={80}
              disabled={busy}
              placeholder={t("versionLabelPlaceholder")}
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
            />
          </label>
          <div className={css.row} style={{ justifyContent: "flex-end" }}>
            <button type="button" className={css.btn} disabled={busy} onClick={() => setNewOpen(false)}>
              {d("cancel")}
            </button>
            <button type="submit" className={css.primary} disabled={busy}>
              {busy ? d("working") : t("newVersion")}
            </button>
          </div>
        </form>
      </StudioActionDialog>

      <StudioActionDialog
        open={renameOpen}
        busy={busy}
        title={t("renameVersionTitle")}
        onClose={() => setRenameOpen(false)}
      >
        <form className={css.stack} onSubmit={(e) => void handleRenameVersion(e)}>
          <label className={css.stack}>
            <FieldCaption>{t("versionLabelInput")}</FieldCaption>
            <input
              autoFocus
              maxLength={80}
              disabled={busy}
              placeholder={t("versionLabelPlaceholder")}
              value={renameLabel}
              onChange={(e) => setRenameLabel(e.target.value)}
            />
          </label>
          <div className={css.row} style={{ justifyContent: "flex-end" }}>
            <button type="button" className={css.btn} disabled={busy} onClick={() => setRenameOpen(false)}>
              {d("cancel")}
            </button>
            <button type="submit" className={css.primary} disabled={busy}>
              {busy ? d("working") : t("renameVersion")}
            </button>
          </div>
        </form>
      </StudioActionDialog>
    </div>
  );
}
