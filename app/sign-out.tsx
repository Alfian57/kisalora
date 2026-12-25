"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { Icon } from "@/app/studio-icon";
import styles from "@/app/workspace.module.css";
import { ConfirmationButton } from "@/app/confirmation-button";

const auth = createAuthClient();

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
        router.replace(destination);
        router.refresh();
      }
    } catch {
      return failed;
    }
  }

  return <ConfirmationButton className={styles.secondary} dialogTitle={confirmationTitle} icon={<Icon name="logout" size={16} />}
        label={label} message={confirmation} onConfirm={signOut} />;
}
