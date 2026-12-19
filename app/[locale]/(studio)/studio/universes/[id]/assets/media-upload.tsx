"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import styles from "@/app/workspace.module.css";
import { FieldCaption } from "@/app/form-fields";
import type messages from "@/messages/en.json";
import { requestError } from "../../../studio-actions";

const formats = {
  image: "image/jpeg,image/png,image/webp",
  audio: ".mp3,.wav,.aac,.m4a",
  video: ".mp4,.webm",
};

export function MediaUpload({ copy, universeId }: { copy: typeof messages.assets; universeId: string }) {
  const [type, setType] = useState<keyof typeof formats>("image");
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
      const base = `/api/v1/universes/${universeId}`;
      const path = type === "image" ? `${base}/uploads` : `${base}/media?type=${type}`;
      const response = await fetch(path, { method: "POST", body: new FormData(form) });
      if (!response.ok) {
        const code = await requestError(response);
        const errors = new Map([
          ["INVALID_IMAGE", copy.invalidImage],
          ["UNSUPPORTED_MEDIA", copy.invalidMedia],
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
      <label><FieldCaption required>{copy.mediaType}</FieldCaption>
        <select disabled={busy} required value={type} onChange={(event) => {
          const value = event.target.value;
          if (value === "image" || value === "audio" || value === "video") setType(value);
        }}>
          <option value="image">{copy.image}</option>
          <option value="audio">{copy.audio}</option>
          <option value="video">{copy.video}</option>
        </select>
      </label>
      <label><FieldCaption required>{copy.choose}</FieldCaption>
        <input key={type} accept={formats[type]} disabled={busy} name="file" required type="file" />
      </label>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <button className={styles.primary} disabled={busy} type="submit">{busy ? copy.uploading : copy.upload}</button>
    </form>
  );
}
