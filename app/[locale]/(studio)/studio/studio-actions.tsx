"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import styles from "@/app/workspace.module.css";
import { ConfirmationButton } from "./confirmation-button";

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

export function SignOut({ label, failed, confirmation, confirmationTitle, destination }: {
  label: string;
  failed: string;
  confirmation: string;
  confirmationTitle: string;
  destination: string;
}) {
  const router = useRouter();

  async function signOut(): Promise<string | void> {
    try {
      const result = await auth.signOut();
      if (result.error) {
        return failed;
      } else {
        router.push(destination);
        router.refresh();
      }
    } catch {
      return failed;
    }
  }

  return (
    <div>
      <ConfirmationButton className={styles.secondary} compactActions dialogTitle={confirmationTitle} icon={<Icon name="logout" size={16} />}
        label={label} message={confirmation} onConfirm={signOut} />
    </div>
  );
}
