"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import styles from "@/app/workspace.module.css";

export function UniverseStateButton({ action, confirmation, destination, failed, id, label }: {
  action: "archive" | "restore" | "delete";
  confirmation?: string;
  destination: string;
  failed: string;
  id: string;
  label: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function update() {
    if (confirmation && !window.confirm(confirmation)) return;
    setBusy(true);
    setError(false);
    try {
      const path = `/api/v1/universes/${id}`;
      const result = await (action === "delete"
        ? fetch(path, { method: "DELETE" })
        : fetch(`${path}/${action}`, { method: "POST" }));
      if (result.ok) {
        router.push(destination);
        router.refresh();
      } else {
        setError(true);
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className={action === "delete" ? styles.danger : styles.secondary}
        disabled={busy} onClick={update} type="button"
      >{label}</button>
      {error && <p className={styles.error} role="alert">{failed}</p>}
    </div>
  );
}
