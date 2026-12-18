"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import styles from "@/app/workspace.module.css";

type DialogueLine = {
  id: string; shotId: string; speaker: string; text: string; spokenLanguage: string;
  voiceProfileCode: string; voiceProfileVersion: number; startMs: number; endMs: number; revision: number;
};

function DialogueLineForm({ line, storyId, shotId, shotDurationMs, storyLanguage, copy }: {
  line?: DialogueLine; storyId: string; shotId: string; shotDurationMs: number; storyLanguage: string; copy: Record<string, string>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const body = {
        ...(line ? { revision: line.revision } : { shotId }),
        speaker: values.get("speaker"), text: values.get("text"), spokenLanguage: values.get("language"),
        voiceProfileCode: values.get("voiceProfileCode"), voiceProfileVersion: Number(values.get("voiceProfileVersion")),
        startMs: Number(values.get("startMs")), endMs: Number(values.get("endMs")),
      };
      const response = await fetch(line ? `/api/v1/dialogue/${line.id}` : `/api/v1/stories/${storyId}/dialogue`, {
        method: line ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) {
        setError(response.status === 409 ? copy.conflict : copy.failed);
      } else {
        setStatus(copy.saved);
        router.refresh();
      }
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!line) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/dialogue/${line.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error("delete");
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return <form className={styles.form} onSubmit={submit}>
    <fieldset className={styles.form} disabled={busy}>
      <label>{copy.speaker}<input defaultValue={line?.speaker ?? ""} maxLength={120} name="speaker" required /></label>
      <label>{copy.text}<textarea defaultValue={line?.text ?? ""} maxLength={2000} name="text" required /></label>
      <div className={styles.grid}>
        <label>{copy.language}<input defaultValue={line?.spokenLanguage ?? storyLanguage} maxLength={35} name="language" required /></label>
        <label>{copy.voiceProfile}<input defaultValue={line?.voiceProfileCode ?? "default"} maxLength={80} name="voiceProfileCode" pattern="[A-Za-z0-9._-]+" required /></label>
        <label>{copy.voiceVersion}<input defaultValue={line?.voiceProfileVersion ?? 1} min={1} name="voiceProfileVersion" type="number" required /></label>
        <label>{copy.startMs}<input defaultValue={line?.startMs ?? 0} min={0} max={1_800_000} name="startMs" type="number" required /></label>
        <label>{copy.endMs}<input defaultValue={line?.endMs ?? shotDurationMs} min={1} max={shotDurationMs} name="endMs" type="number" required /></label>
      </div>
      <div className={styles.actions}>
        <button className={styles.primary} type="submit">{busy ? copy.working : line ? copy.save : copy.add}</button>
        {line && <button className={styles.secondary} onClick={() => {
          if (window.confirm(copy.confirmDelete)) void remove();
        }} type="button">{copy.delete}</button>}
      </div>
    </fieldset>
    {status && <p aria-live="polite" className={styles.cardText} role="status">{status}</p>}
    {error && <p aria-live="polite" className={styles.error} role="alert">{error}</p>}
  </form>;
}

export function DialogueEditor({ lines, storyId, shotId, shotTitle, shotDurationMs, storyLanguage, copy }: {
  lines: DialogueLine[]; storyId: string; shotId: string; shotTitle: string;
  shotDurationMs: number; storyLanguage: string; copy: Record<string, string>;
}) {
  return <details className={styles.section}>
    <summary>{copy.title} · {lines.length}</summary>
    <div className={styles.stack}>
      {lines.map((line) => <article className={styles.panel} key={line.id}>
        <h4>{line.speaker} · {line.startMs}–{line.endMs} ms</h4>
        <p className={styles.cardText}>{line.text}</p>
        <details><summary>{copy.editLine}</summary>
          <DialogueLineForm copy={copy} line={line} shotDurationMs={shotDurationMs} shotId={shotId} storyId={storyId} storyLanguage={storyLanguage} />
        </details>
      </article>)}
      <details><summary>{copy.addLine}</summary>
        <DialogueLineForm copy={copy} shotDurationMs={shotDurationMs} shotId={shotId} storyId={storyId} storyLanguage={storyLanguage} />
      </details>
      {lines.length === 0 && <p className={styles.cardText}>{copy.empty}</p>}
    </div>
    <p className={styles.cardText}>{copy.timeHint} · {shotTitle}</p>
  </details>;
}
