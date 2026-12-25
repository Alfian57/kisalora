"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { hasLocale } from "next-intl";
import { routing, type Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { UserAvatar } from "@/app/user-avatar";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";
import { AvatarEditorDialog } from "./avatar-editor-dialog";
import avatarStyles from "./avatar-editor.module.css";

export function ProfileForm({ account, copy, locale }: {
  account: { name: string; locale: string; avatarUrl?: string | null };
  copy: typeof messages.studio;
  locale: Locale;
}) {
  const isId = locale === "id";
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [localeSelection, setLocaleSelection] = useState<{ base: Locale; value: Locale }>({
    base: locale,
    value: locale,
  });
  const selectedLocale = localeSelection.base === locale ? localeSelection.value : locale;
  const [avatarUrl, setAvatarUrl] = useState<string | null>(account.avatarUrl ?? null);
  const [editorSource, setEditorSource] = useState<string | null>(null);

  function handlePickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = "";
    if (!file.type.startsWith("image/") || file.size > 5_000_000) {
      notifyError(isId ? "Pilih file PNG, JPEG, atau WebP (maks 5 MB)." : "Choose a PNG, JPEG, or WebP image (max 5 MB).");
      return;
    }
    const url = URL.createObjectURL(file);
    setEditorSource(url);
  }

  function closeEditor() {
    if (editorSource?.startsWith("blob:")) URL.revokeObjectURL(editorSource);
    setEditorSource(null);
  }

  async function removeAvatar() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/v1/me/avatar", { method: "DELETE" });
      if (!res.ok) {
        notifyError(isId ? "Gagal menghapus avatar." : "Failed to remove avatar.");
        return;
      }
      setAvatarUrl(null);
      notifySuccess(isId ? "Avatar dihapus." : "Avatar removed.");
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menghapus avatar." : "Failed to remove avatar.");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const nextLocale = fields.get("locale");
    if (!name || typeof nextLocale !== "string" || !hasLocale(routing.locales, nextLocale)) {
      setError(copy.validation);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/v1/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, locale: nextLocale }),
      });
      if (!response.ok) {
        notifyError(response.status === 401 ? copy.unauthenticated : copy.unavailable);
      } else if (nextLocale !== locale) {
        notifySuccess(copy.saved);
        router.replace(`/${nextLocale}/studio/settings`);
      } else {
        notifySuccess(copy.saved);
        router.refresh();
      }
    } catch {
      notifyError(copy.unavailable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={handlePickFile}
        />
        <Tooltip content={isId ? "Klik untuk unggah atau ubah avatar" : "Click to upload or change avatar"} side="top">
          <button
            type="button"
            className={avatarStyles.avatarTrigger}
            disabled={busy}
            aria-label={isId ? "Unggah atau ubah foto profil" : "Upload or edit profile photo"}
            onClick={() => fileInputRef.current?.click()}
          >
            <UserAvatar name={account.name} avatarUrl={avatarUrl} size={64} />
            <span className={avatarStyles.avatarEditBadge} aria-hidden="true">
              <Icon name="edit" size={12} />
            </span>
          </button>
        </Tooltip>
        <div style={{ display: "grid", gap: "0.3rem" }}>
          <div className={avatarStyles.avatarMetaRow}>
            <strong>{isId ? "Foto Profil / Avatar" : "Profile Photo / Avatar"}</strong>
            {avatarUrl && (
              <div className={avatarStyles.avatarIconActions}>
                <Tooltip content={isId ? "Sesuaikan ulang" : "Re-edit"} side="top">
                  <button
                    type="button"
                    className={avatarStyles.avatarIconBtn}
                    disabled={busy}
                    aria-label={isId ? "Sesuaikan ulang avatar" : "Re-edit avatar"}
                    onClick={() => setEditorSource(avatarUrl)}
                  >
                    <Icon name="crop" size={14} />
                  </button>
                </Tooltip>
                <Tooltip content={isId ? "Hapus" : "Remove"} side="top">
                  <button
                    type="button"
                    className={`${avatarStyles.avatarIconBtn} ${avatarStyles.avatarIconBtnDanger}`}
                    disabled={busy}
                    aria-label={isId ? "Hapus avatar" : "Remove avatar"}
                    onClick={removeAvatar}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </Tooltip>
              </div>
            )}
          </div>
          <small style={{ opacity: 0.72 }}>
            {isId
              ? "Klik avatar untuk mengunggah atau mengganti foto. PNG, JPEG, atau WebP (maks 5 MB)."
              : "Click the avatar to upload or change your photo. PNG, JPEG, or WebP (max 5 MB)."}
          </small>
        </div>
      </div>

      <form className={styles.form} onSubmit={save}>
        <label><FieldCaption required>{copy.profileName}</FieldCaption>
          <input defaultValue={account.name} maxLength={120} name="name" placeholder={copy.profileNamePlaceholder} required />
        </label>
        <label><FieldCaption required>{copy.locale}</FieldCaption>
          <select
            name="locale"
            required
            value={selectedLocale}
            onChange={(event) => {
              const next = event.target.value;
              if (hasLocale(routing.locales, next)) {
                setLocaleSelection({ base: locale, value: next });
              }
            }}
          >
            <option value="en">{copy.english}</option>
            <option value="id">{copy.indonesian}</option>
          </select>
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <button className={styles.primary} disabled={busy} style={{ minWidth: "10.5rem" }} type="submit">{busy ? copy.working : copy.save}</button>
      </form>

      {editorSource && (
        <AvatarEditorDialog
          open
          sourceUrl={editorSource}
          onClose={closeEditor}
          onSaved={(nextUrl) => setAvatarUrl(nextUrl)}
        />
      )}
    </div>
  );
}
