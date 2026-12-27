"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifyError } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";
import { ConfirmationButton } from "@/app/confirmation-button";

export function UniverseStateButton({ action, confirmation, destination, failed, id, label, restorePrivate = false }: {
  action: "archive" | "restore" | "delete";
  restorePrivate?: boolean;
  confirmation?: { message: string; subject: string };
  destination: string;
  failed: string;
  id: string;
  label: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function update() {
    try {
      const path = `/api/v1/universes/${id}`;
      const result = await (action === "delete"
        ? fetch(path, { method: "DELETE" })
        : fetch(`${path}/${action}${restorePrivate ? "?private=true" : ""}`, { method: "POST" }));
      if (!result.ok) return failed;
      router.push(destination);
      router.refresh();
    } catch {
      return failed;
    }
  }

  async function run() {
    setBusy(true);
    const error = await update();
    if (error) notifyError(error);
    setBusy(false);
  }

  const icon = action === "delete" ? <Icon name="trash" size={16} />
    : action === "archive" ? <Icon name="archive" size={16} />
      : undefined;

  return (
    <div>
      {confirmation ? (
        <ConfirmationButton className={styles.danger} destructive icon={icon} label={label} {...confirmation} onConfirm={update} />
      ) : (
        <button className={styles.secondary} disabled={busy} onClick={run} type="button">
          {icon}
          {label}
        </button>
      )}
    </div>
  );
}
