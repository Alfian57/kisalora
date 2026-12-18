"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { requestError } from "../../../studio-actions";

export function ImageUpload({ copy, path }: { copy: typeof messages.assets; path: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setStatus("");
    setBusy(true);
    const form = event.currentTarget;
    try {
      const response = await fetch(path, { method: "POST", body: new FormData(form) });
      if (!response.ok) {
        const code = await requestError(response);
        const errors = new Map([
          ["INVALID_IMAGE", copy.invalidImage],
          ["PAYLOAD_TOO_LARGE", copy.tooLarge],
          ["STORAGE_QUOTA_EXCEEDED", copy.quota],
          ["JOB_LIMIT_REACHED", copy.quota],
        ]);
        setError(errors.get(code) ?? copy.failed);
        return;
      }
      form.reset();
      setStatus(copy.saved);
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={upload}>
      <label>{copy.choose}
        <input accept="image/jpeg,image/png,image/webp" name="file" required type="file" />
      </label>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <button className={styles.primary} disabled={busy} type="submit">{busy ? copy.uploading : copy.upload}</button>
    </form>
  );
}
