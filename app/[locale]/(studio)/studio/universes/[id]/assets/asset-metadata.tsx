"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type messages from "@/messages/en.json";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../../../studio-actions";
import { CardField } from "../studio-cards";
import prodCss from "../production.module.css";
import cardCss from "../studio-cards.module.css";

export function AssetMetadata({ asset, copy, parents, editable = true, onMutated }: {
  asset: { id: string; title: string; tags: string[]; originPrompt: string; originProvider: string; archived: boolean; folder: string; parentAssetId: string | null };
  parents: { id: string; name: string }[];
  copy: typeof messages.assets;
  editable?: boolean;
  onMutated?: () => void;
}) {
  const t = useTranslations("production");
  const pt = useTranslations("persona");
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  async function deletePermanent() {
    if (busy || !asset.archived) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/assets/${encodeURIComponent(asset.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const code = await requestError(response);
        notifyError(code === "ASSET_IN_USE" ? copy.deletePermanentInUse : copy.deletePermanentFailed);
        return;
      }
      setDeleteOpen(false);
      notifySuccess(copy.deletePermanentDone);
      onMutated?.();
      router.refresh();
    } catch {
      notifyError(copy.deletePermanentFailed);
    } finally {
      setBusy(false);
    }
  }

  async function update(payload: object, closeOnDone = false) {
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/assets/${asset.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const code = await requestError(response);
        notifyError(code === "ASSET_IN_TIMELINE" ? t("assetInTimeline") : copy.metadataFailed);
        return;
      }
      notifySuccess(copy.metadataSaved);
      if (closeOnDone) setEditing(false);
      onMutated?.();
      router.refresh();
    } catch {
      notifyError(copy.metadataFailed);
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void update({
      folder: data.get("folder"),
      parentAssetId: data.get("parent") || null,
      title: data.get("title"),
      tags: [...new Set(String(data.get("tags") ?? "").split(",").map((value) => value.trim()).filter(Boolean))],
      originProvider: data.get("originProvider"),
      originPrompt: data.get("originPrompt"),
    }, true);
  }

  const parentName = parents.find((item) => item.id === asset.parentAssetId)?.name;

  return (
    <section className={cardCss.card}>
      <div className={cardCss.cardHead}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name="sliders" size={14} />
            {copy.metadata}
          </span>
        </div>
        {editable && (
          <div style={{ display: "flex", gap: 6 }}>
            <Tooltip content={asset.archived ? copy.restoreAsset : copy.archiveAsset} side="top">
              <button
                type="button"
                className={cardCss.iconEditBtn}
                disabled={busy}
                aria-label={asset.archived ? copy.restoreAsset : copy.archiveAsset}
                onClick={() => void update({ archived: !asset.archived })}
              >
                <Icon name={asset.archived ? "history" : "archive"} size={14} />
              </button>
            </Tooltip>
            {asset.archived && (
              <Tooltip content={copy.deletePermanent} side="top">
                <button
                  type="button"
                  className={cardCss.iconEditBtn}
                  disabled={busy}
                  aria-label={copy.deletePermanent}
                  onClick={() => setDeleteOpen(true)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </Tooltip>
            )}
            <Tooltip content={editing ? t("close") : t("edit")} side="top">
              <button
                type="button"
                className={cardCss.iconEditBtn}
                data-active={editing || undefined}
                aria-label={editing ? t("close") : t("edit")}
                onClick={() => setEditing((v) => !v)}
              >
                <Icon name={editing ? "close" : "edit"} size={14} />
              </button>
            </Tooltip>
          </div>
        )}
      </div>

      {editing && editable ? (
        <form className={cardCss.panelStack} onSubmit={save}>
          <CardField name="title" title={copy.assetTitle} max={120} value={asset.title} placeholder={copy.assetTitlePlaceholder} disabled={busy} />
          <CardField name="folder" title={t("folder")} max={80} value={asset.folder} placeholder={copy.folderPlaceholder} disabled={busy} />
          <CardField
            name="parent"
            title={t("previousVersion")}
            value={asset.parentAssetId}
            options={parents.map((p) => ({ value: p.id, label: p.name }))}
            disabled={busy}
          />
          <CardField name="tags" title={copy.tags} max={395} value={asset.tags.join(", ")} placeholder={copy.tagsPlaceholder} disabled={busy} />
          <CardField name="originProvider" title={copy.originProvider} max={120} value={asset.originProvider} placeholder={copy.originProviderPlaceholder} disabled={busy} />
          <CardField name="originPrompt" title={copy.originPrompt} max={2000} multiline rows={3} value={asset.originPrompt} placeholder={copy.originPromptPlaceholder} disabled={busy} />
          <div className={cardCss.footerActions}>
            <button type="button" className={prodCss.btn} onClick={() => setEditing(false)} disabled={busy}>
              {pt("cancel")}
            </button>
            <button type="submit" className={prodCss.primary} disabled={busy}>
              <Icon name="save" size={14} />
              {copy.saveMetadata}
            </button>
          </div>
        </form>
      ) : (
        <div className={cardCss.panelStack}>
          {asset.folder && (
            <div className={cardCss.traitBox}>
              <small>{t("folder")}</small>
              <p>{asset.folder}</p>
            </div>
          )}
          {parentName && (
            <div className={cardCss.traitBox}>
              <small>{t("previousVersion")}</small>
              <p>{parentName}</p>
            </div>
          )}
          {asset.originProvider && (
            <div className={cardCss.traitBox}>
              <small>{copy.originProvider}</small>
              <p>{asset.originProvider}</p>
            </div>
          )}
          {asset.originPrompt && (
            <div className={cardCss.traitBox}>
              <small>{copy.originPrompt}</small>
              <p>{asset.originPrompt}</p>
            </div>
          )}
        </div>
      )}
      {deleteOpen && (
        <ConfirmationDialog
          title={copy.deletePermanent}
          message={copy.deletePermanentSingleBody}
          subject={asset.title || asset.id}
          label={copy.deletePermanent}
          destructive
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => deletePermanent()}
        />
      )}
    </section>
  );
}
