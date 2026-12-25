"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import type messages from "@/messages/en.json";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";
import { requestError } from "../../studio-actions";

type Copy = Pick<typeof messages.creative, "busy" | "saved" | "failed" | "noReference" | "planLimit" | "validation" | "fieldPlaceholder">;
const resultData = z.object({ data: z.unknown() });

async function failure(response: Response, copy: Copy) {
  const code = await requestError(response);
  if (code === "PLAN_LIMIT_REACHED") return { message: copy.planLimit, isValidation: false };
  if (code === "VALIDATION_ERROR" || code === "INVALID_REFERENCE") return { message: copy.validation, isValidation: true };
  return { message: copy.failed, isValidation: false };
}

export function CreativeAction({ copy, file, label, path, payload }: {
  copy: Copy;
  file?: string;
  payload?: Record<string, string>;
  label: string;
  path: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      const response = await fetch(path, { method: "POST", ...(payload && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }) });
      if (!response.ok) {
        notifyError((await failure(response, copy)).message);
        return;
      }
      if (file) {
        const result = resultData.parse(await response.json());
        const url = URL.createObjectURL(new Blob([JSON.stringify(result.data, null, 2)], {
          type: "application/json",
        }));
        const download = document.createElement("a");
        download.href = url;
        download.download = file;
        download.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        router.refresh();
      }
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className={styles.secondary} disabled={busy} onClick={submit} type="button">{busy ? copy.busy : label}</button>
    </div>
  );
}
