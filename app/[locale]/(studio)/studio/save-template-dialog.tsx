"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import styles from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import { templateCategories, type TemplateCategory } from "@/modules/universe/template-contracts";
import { requestError } from "./studio-actions";

export type SaveTemplateTarget = {
  id: string;
  name: string;
  description?: string;
  genre?: string;
};

export function SaveTemplateDialog({ target, onClose }: {
  target: SaveTemplateTarget | null;
  onClose: () => void;
}) {
  const t = useTranslations("templates");
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(target ? `${target.name} Template` : "");
  const [description, setDescription] = useState(target?.description ?? "");
  const [genre, setGenre] = useState(target?.genre ?? "");
  const [category, setCategory] = useState<TemplateCategory>("general");
  const [includeMedia, setIncludeMedia] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (target) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [target]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || busy) return;
    if (!name.trim()) {
      setError(t("validationError"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          universeId: target.id,
          name: name.trim(),
          description: description.trim(),
          genre: genre.trim(),
          category,
          includeMedia,
        }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(code === "PLAN_LIMIT_REACHED" ? t("limitReached") : code === "VALIDATION_ERROR" ? t("validationError") : t("failed"));
        return;
      }
      notifySuccess(t("saved"));
      router.refresh();
      onClose();
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog
      ref={dialogRef}
      wide
      busy={busy}
      title={t("saveDialogTitle")}
      description={t("saveDialogDescription")}
      onClose={onClose}
    >
      <form className={styles.form} onSubmit={submit} style={{ marginTop: "0.9rem" }}>
        <div className={dialogStyles.cols2}>
          <label>
            <FieldCaption required>{t("name")}</FieldCaption>
            <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)}
              placeholder={t("namePlaceholder")} disabled={busy} />
          </label>
          <label>
            <FieldCaption>{t("genre")}</FieldCaption>
            <input maxLength={80} value={genre} onChange={(e) => setGenre(e.target.value)}
              placeholder={t("genrePlaceholder")} disabled={busy} />
          </label>
        </div>
        <div className={dialogStyles.cols2}>
          <label>
            <FieldCaption required>{t("category")}</FieldCaption>
            <select value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory)} disabled={busy}>
              {templateCategories.map((cat) => (
                <option key={cat} value={cat}>{t(`categories.${cat}`)}</option>
              ))}
            </select>
          </label>
          <label className={dialogStyles.check} style={{ marginBlockStart: "1.1rem" }}>
            <input type="checkbox" checked={includeMedia} onChange={(e) => setIncludeMedia(e.target.checked)} disabled={busy} />
            <span>
              <strong>{t("includeMedia")}</strong>
              <br />
              <small style={{ color: "var(--text-muted)" }}>{t("includeMediaHint")}</small>
            </span>
          </label>
        </div>
        <label>
          <FieldCaption>{t("description")}</FieldCaption>
          <textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder={t("descriptionPlaceholder")} disabled={busy} />
        </label>
        {error && <p className={dialogStyles.error} role="alert">{error}</p>}
        <div className={dialogStyles.actions}>
          <button type="button" className={styles.secondary} onClick={onClose} disabled={busy}>{t("cancel")}</button>
          <button type="submit" className={styles.primary} disabled={busy}>
            <Icon name="copy" size={15} />{t("save")}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}

export function SaveTemplateButton({ target }: { target: SaveTemplateTarget }) {
  const t = useTranslations("templates");
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={styles.secondary} onClick={() => setOpen(true)}>
      <Icon name="copy" size={16} />{t("saveAsTemplate")}
    </button>
    {open && <SaveTemplateDialog key={target.id} target={target} onClose={() => setOpen(false)} />}
  </>;
}
