"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";

type Profile = { slug: string; displayName: string; bio: string; isPublic: boolean } | null;
type Entry = { universeId: string; universeName: string; title: string; preview: string; published: boolean };
type PortfolioCopy = Record<
  "slug" | "slugPlaceholder" | "displayName" | "displayNamePlaceholder" | "bio" | "bioPlaceholder"
  | "makePublic" | "privacy" | "save" | "working" | "saved" | "failed" | "entryTitle" | "entryTitlePlaceholder"
  | "preview" | "previewPlaceholder" | "publishThis" | "profileMustBePublic" | "saveEntry" | "hidden" | "unpublish",
  string
>;

async function send(path: string, method: "PATCH" | "POST" | "DELETE", body?: unknown) {
  return fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function PortfolioProfileForm({ profile, copy }: { profile: Profile; copy: PortfolioCopy }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    const values = new FormData(event.currentTarget);
    try {
      const response = await send("/api/v1/portfolio/profile", "PATCH", {
        slug: values.get("slug"), displayName: values.get("displayName"), bio: values.get("bio"),
        isPublic: values.get("isPublic") === "on",
      });
      if (!response.ok) throw new Error("save");
      notifySuccess(copy.saved);
      router.refresh();
    } catch {
      notifyError(copy.failed);
    } finally {
      setPending(false);
    }
  }

  return <form className={styles.form} onSubmit={submit}>
    <label><FieldCaption required>{copy.slug}</FieldCaption><input autoComplete="off" defaultValue={profile?.slug ?? ""} maxLength={48} name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder={copy.slugPlaceholder} required /></label>
    <label><FieldCaption required>{copy.displayName}</FieldCaption><input defaultValue={profile?.displayName ?? ""} maxLength={80} name="displayName" placeholder={copy.displayNamePlaceholder} required /></label>
    <label><FieldCaption>{copy.bio}</FieldCaption><textarea defaultValue={profile?.bio ?? ""} maxLength={500} name="bio" placeholder={copy.bioPlaceholder} /></label>
    <label className={styles.checkRow}><input defaultChecked={profile?.isPublic ?? false} name="isPublic" type="checkbox" /><FieldCaption>{copy.makePublic}</FieldCaption></label>
    <p className={styles.cardText}>{copy.privacy}</p>
    <button className={styles.primary} disabled={pending} type="submit">{pending ? copy.working : copy.save}</button>
  </form>;
}

export function PortfolioEntryForm({ entry, universeId, universeName, profilePublic, copy }: {
  entry?: Entry; universeId: string; universeName: string; profilePublic: boolean; copy: PortfolioCopy;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    const values = new FormData(event.currentTarget);
    try {
      const response = await send(`/api/v1/universes/${universeId}/portfolio`, "POST", {
        title: values.get("title"), preview: values.get("preview"), published: values.get("published") === "on",
      });
      if (!response.ok) throw new Error("save");
      notifySuccess(copy.saved);
      router.refresh();
    } catch {
      notifyError(copy.failed);
    } finally {
      setPending(false);
    }
  }

  async function unpublish() {
    setPending(true);
    try {
      const response = await send(`/api/v1/universes/${universeId}/portfolio`, "DELETE");
      if (!response.ok) throw new Error("save");
      notifySuccess(copy.hidden);
      router.refresh();
    } catch {
      notifyError(copy.failed);
    } finally {
      setPending(false);
    }
  }

  return <article className={styles.panel}>
    <h3 className={styles.cardTitle}>{universeName}</h3>
    <form className={styles.form} onSubmit={submit}>
      <label><FieldCaption required>{copy.entryTitle}</FieldCaption><input defaultValue={entry?.title ?? universeName} maxLength={100} name="title" placeholder={copy.entryTitlePlaceholder} required /></label>
      <label><FieldCaption required>{copy.preview}</FieldCaption><textarea defaultValue={entry?.preview ?? ""} maxLength={2400} name="preview" placeholder={copy.previewPlaceholder} required /></label>
      <label className={styles.checkRow}><input defaultChecked={entry?.published ?? false} disabled={!profilePublic} name="published" type="checkbox" /><FieldCaption>{copy.publishThis}</FieldCaption></label>
      {!profilePublic && <p className={styles.cardText}>{copy.profileMustBePublic}</p>}
      <button className={styles.primary} disabled={pending} type="submit">{pending ? copy.working : copy.saveEntry}</button>
      {entry?.published && <button className={styles.secondary} disabled={pending} onClick={unpublish} type="button">{copy.unpublish}</button>}
    </form>
  </article>;
}
