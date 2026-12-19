"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import styles from "@/app/workspace.module.css";

export function AssetMetadata({ asset, copy }: {
  asset: { id: string; title: string; tags: string[]; originPrompt: string; originProvider: string; archived: boolean };
  copy: typeof messages.assets;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function update(payload: object) {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch(`/api/v1/assets/${asset.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      if (!response.ok) { setError(copy.metadataFailed); return; }
      setSaved(true);
      router.refresh();
    } catch {
      setError(copy.metadataFailed);
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void update({
      title: data.get("title"),
      tags: [...new Set(String(data.get("tags") ?? "").split(",").map((value) => value.trim()).filter(Boolean))],
      originProvider: data.get("originProvider"),
      originPrompt: data.get("originPrompt"),
    });
  }

  return <details>
    <summary>{copy.metadata}</summary>
    <form className={styles.form} onSubmit={save}>
      <fieldset className={styles.form} disabled={busy}>
        <legend>{copy.metadata}</legend>
        <label><FieldCaption>{copy.assetTitle}</FieldCaption><input name="title" maxLength={120} defaultValue={asset.title} placeholder={copy.assetTitlePlaceholder} /></label>
        <label><FieldCaption>{copy.tags}</FieldCaption><input name="tags" maxLength={395} defaultValue={asset.tags.join(", ")} placeholder={copy.tagsPlaceholder} /></label>
        <label><FieldCaption>{copy.originProvider}</FieldCaption><input name="originProvider" maxLength={120} defaultValue={asset.originProvider} placeholder={copy.originProviderPlaceholder} /></label>
        <label><FieldCaption>{copy.originPrompt}</FieldCaption><textarea name="originPrompt" maxLength={2000} defaultValue={asset.originPrompt} placeholder={copy.originPromptPlaceholder} /></label>
        <div className={styles.actions}>
          <button type="submit" className={styles.secondary}>{copy.saveMetadata}</button>
          <button type="button" className={styles.secondary} onClick={() => void update({ archived: !asset.archived })}>
            {asset.archived ? copy.restoreAsset : copy.archiveAsset}
          </button>
        </div>
      </fieldset>
    </form>
    {saved && <p role="status">{copy.metadataSaved}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </details>;
}
