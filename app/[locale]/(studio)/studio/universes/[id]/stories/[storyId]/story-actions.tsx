"use client";

import { useRouter } from "next/navigation";
import { useState, type DragEvent, type FormEvent } from "react";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import styles from "@/app/workspace.module.css";
import { sceneStateFields } from "@/modules/story/schemas";
import type { SceneState } from "@/db/schema";

type Copy = typeof messages.storyEditor;
type Ordered = { id: string; title: string };

function mutate(path: string, method: "DELETE" | "PATCH" | "POST", payload: object) {
  return fetch(path, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
}

export function OrderControls({ items, path, revision, copy }: {
  items: Ordered[]; path: string; revision: number; copy: Copy;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);

  async function move(from: number, to: number) {
    if (busy || from < 0 || to < 0 || from === to || to >= items.length) return;
    const ids = items.map(({ id }) => id);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    setBusy(true);
    setError("");
    try {
      const response = await mutate(path, "POST", { ids, revision });
      if (!response.ok) setError(response.status === 409 ? copy.conflict : copy.failed);
      else router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  function drop(event: DragEvent, index: number) {
    event.preventDefault();
    const from = items.findIndex(({ id }) => id === dragId);
    setDragId(null);
    void move(from, index);
  }

  if (items.length < 2) return null;
  return <details className={styles.section}>
    <summary>{copy.reorder}</summary>
    <ol className={styles.stack} aria-label={copy.reorder} aria-busy={busy}>
      {items.map(({ id, title }, index) => <li key={id} draggable={!busy}
        onDragStart={(event) => { event.dataTransfer.setData("text/plain", title); setDragId(id); }}
        onDragEnd={() => setDragId(null)} onDragOver={(event) => { if (dragId) event.preventDefault(); }}
        onDrop={(event) => drop(event, index)}>
        {title}
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} aria-label={`${copy.up} · ${title}`} disabled={busy || index === 0} onClick={() => void move(index, index - 1)}>{copy.up}</button>
          <button type="button" className={styles.secondary} aria-label={`${copy.down} · ${title}`} disabled={busy || index === items.length - 1} onClick={() => void move(index, index + 1)}>{copy.down}</button>
        </div>
      </li>)}
    </ol>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </details>;
}

export function RemoveItem({ name, path, revision, copy, destination }: {
  name: string; path: string; revision: number; copy: Copy; destination?: string;
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    setBusy(true);
    setError("");
    try {
      const response = await mutate(path, "DELETE", { revision });
      if (!response.ok) setError(response.status === 409 ? copy.conflict : copy.failed);
      else if (destination) router.replace(destination);
      else router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return <div>
    {!confirm ? <button type="button" className={styles.secondary} onClick={() => setConfirm(true)}>{copy.remove}</button>
      : <div>
        <p>{copy.confirm} <strong>{name}</strong></p>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => void remove()}>{copy.remove}</button>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => { setConfirm(false); setError(""); }}>{copy.cancel}</button>
        </div>
      </div>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </div>;
}

export function SceneEditor({ scene, copy, locations }: {
  scene: { id: string; revision: number; title: string; summary: string; before: SceneState; after: SceneState; transition: string; locationVersionId: string | null };
  copy: Copy; locations: { value: string; label: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    function state(phase: "before" | "after") {
      return Object.fromEntries(sceneStateFields.map((field) => [field, String(data.get(`${phase}-${field}`) ?? "")]));
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const response = await mutate(`/api/v1/scenes/${scene.id}`, "PATCH", {
        revision: scene.revision, title: data.get("title"), summary: data.get("summary"),
        locationVersionId: data.get("location") || null, before: state("before"), after: state("after"), transition: data.get("transition"),
      });
      if (!response.ok) setError(response.status === 409 ? copy.conflict : copy.failed);
      else { setStatus(copy.saved); router.refresh(); }
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return <form className={styles.form} onSubmit={save}>
    <fieldset className={styles.form} disabled={busy}>
      <legend>{copy.sceneDetails}</legend>
      <label><FieldCaption required>{copy.title}</FieldCaption><input name="title" required maxLength={120} defaultValue={scene.title} placeholder={copy.fieldPlaceholder.replace("{field}", copy.title.toLocaleLowerCase())} /></label>
      <label><FieldCaption>{copy.synopsis}</FieldCaption><textarea name="summary" maxLength={1000} defaultValue={scene.summary} placeholder={copy.fieldPlaceholder.replace("{field}", copy.synopsis.toLocaleLowerCase())} /></label>
      <label><FieldCaption>{copy.location}</FieldCaption><select name="location" defaultValue={scene.locationVersionId ?? ""}>
        <option value="">{copy.noLocation}</option>
        {locations.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {(["before", "after"] as const).map((phase) => <fieldset key={phase} className={styles.form}>
        <legend>{copy[phase]}</legend>
        {sceneStateFields.map((field) => <label key={field}><FieldCaption>{copy[field]}</FieldCaption>
          <input name={`${phase}-${field}`} defaultValue={scene[phase][field]} maxLength={240} placeholder={copy.fieldPlaceholder.replace("{field}", copy[field].toLocaleLowerCase())} />
        </label>)}
      </fieldset>)}
      <label><FieldCaption>{copy.transition}</FieldCaption><input name="transition" maxLength={500} defaultValue={scene.transition} placeholder={copy.fieldPlaceholder.replace("{field}", copy.transition.toLocaleLowerCase())} /></label>
      <button type="submit" className={styles.primary}>{copy.save}</button>
    </fieldset>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </form>;
}
