"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { notifyError } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";

const auth = createAuthClient();
const apiError = z.object({ error: z.object({ code: z.string() }) });

export async function requestError(response: Response) {
  try {
    const parsed = apiError.safeParse(await response.json());
    return parsed.success ? parsed.data.error.code : "";
  } catch {
    return "";
  }
}

export function SignOut({ label, failed, destination }: {
  label: string;
  failed: string;
  destination: string;
}) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function signOut() {
    setBusy(true);
    try {
      const result = await auth.signOut();
      if (result.error) {
        notifyError(failed);
      } else {
        router.push(destination);
        router.refresh();
      }
    } catch {
      notifyError(failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className={styles.secondary} disabled={busy} onClick={signOut} type="button">{label}</button>
    </div>
  );
}
