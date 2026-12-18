"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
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
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function signOut() {
    setBusy(true);
    setError(false);
    try {
      const result = await auth.signOut();
      if (result.error) {
        setError(true);
      } else {
        router.push(destination);
        router.refresh();
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className={styles.secondary} disabled={busy} onClick={signOut} type="button">{label}</button>
      {error && <p role="alert">{failed}</p>}
    </div>
  );
}
