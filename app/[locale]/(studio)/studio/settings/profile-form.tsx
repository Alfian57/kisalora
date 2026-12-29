"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { hasLocale } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { UserAvatar } from "@/app/user-avatar";
import styles from "@/app/workspace.module.css";
import { routing, type Locale } from "@/i18n/routing";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { DEFAULT_ADMIN_AVATAR_KEY, defaultAvatarUrl, isDefaultAvatarUrl } from "@/modules/asset/defaults";
import type messages from "@/messages/en.json";
import { AvatarEditorDialog } from "./avatar-editor-dialog";
import avatarStyles from "./avatar-editor.module.css";
import css from "./settings.module.css";

export function ProfileForm({ account, copy, locale }: {
  account: { name: string; email: string; locale: string; avatarUrl?: string | null };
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
    const wasDefault = isDefaultAvatarUrl(avatarUrl);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/me/avatar", { method: "DELETE" });
      if (!res.ok) {
        notifyError(isId ? "Gagal menghapus avatar." : "Failed to remove avatar.");
        return;
      }
      const payload = (await res.json().catch(() => null)) as { data?: { avatarUrl?: string | null } } | null;
      const nextUrl = typeof payload?.data?.avatarUrl === "string" ? payload.data.avatarUrl : null;
      setAvatarUrl(nextUrl);
      notifySuccess(
        wasDefault
          ? isId
            ? "Avatar diganti dengan varian bawaan acak lainnya."
            : "Avatar switched to another random default variant."
          : isId
            ? "Foto profil dihapus dan diganti dengan avatar bawaan acak."
            : "Profile photo removed and switched to a random default avatar.",
      );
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
    <div className={css.profileBody}>
      <div className={css.identityRow}>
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

        <div className={css.identityCopy}>
          <div className={avatarStyles.avatarMetaRow}>
            <strong className={css.identityName}>{account.name}</strong>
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
                {avatarUrl !== defaultAvatarUrl(DEFAULT_ADMIN_AVATAR_KEY) && (
                  <Tooltip
                    content={
                      isDefaultAvatarUrl(avatarUrl)
                        ? isId
                          ? "Hapus & acak ulang avatar bawaan"
                          : "Remove & pick another default avatar"
                        : isId
                          ? "Hapus foto profil"
                          : "Remove profile photo"
                    }
                    side="top"
                  >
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
                )}
              </div>
            )}
          </div>
          <span className={css.identityEmail}>{account.email}</span>
          <span className={css.avatarHint}>
            {isId
              ? "Foto profil · PNG, JPEG, atau WebP (maks. 5 MB)"
              : "Profile photo · PNG, JPEG, or WebP (max. 5 MB)"}
          </span>
        </div>
      </div>

      <div className={css.divider} aria-hidden="true" />

      <form className={`${styles.form} ${css.profileForm}`} onSubmit={save}>
        <label>
          <FieldCaption required>{copy.profileName}</FieldCaption>
          <input defaultValue={account.name} maxLength={120} name="name" placeholder={copy.profileNamePlaceholder} required />
        </label>
        <label>
          <FieldCaption required>{copy.locale}</FieldCaption>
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
        {error && <p className={`${styles.error} ${css.fullRow}`} role="alert">{error}</p>}
        <div className={css.profileActions}>
          <button className={styles.primary} disabled={busy} type="submit">
            {busy ? copy.working : copy.save}
          </button>
        </div>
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
