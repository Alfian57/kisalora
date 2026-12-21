"use client";

import { useEffect, useRef, useState } from "react";
import type messages from "@/messages/en.json";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { PasswordChangeForm } from "./password-change-form";
import styles from "./password-change.module.css";

type PasswordChangeCopy = typeof messages.passwordChange;

export function ForcedPasswordChangeDialog({ copy }: { copy: PasswordChangeCopy }) {
  return <PasswordChangeDialog copy={copy} required />;
}

export function ChangePasswordMenuItem({ copy }: { copy: PasswordChangeCopy }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button aria-haspopup="dialog" ref={trigger} onClick={() => setOpen(true)} type="button">
      <Icon name="lock" size={16} />{copy.change}
    </button>
    {open && <PasswordChangeDialog copy={copy} onClose={() => { setOpen(false); trigger.current?.focus(); }} />}
  </>;
}

function PasswordChangeDialog({ copy, required = false, onClose }: {
  copy: PasswordChangeCopy;
  required?: boolean;
  onClose?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) {
      element.showModal();
      element.querySelector<HTMLInputElement>('[name="currentPassword"]')?.focus();
    }
  }, []);

  function changed() {
    if (required) {
      window.location.reload();
    } else {
      dialog.current?.close();
      notifySuccess(copy.changed);
    }
  }

  return <WorkspaceDialog busy={busy} className={styles.dialog} ref={dialog} onClose={onClose} required={required}
    title={required ? copy.title : copy.change} description={required ? copy.description : copy.optionalDescription}>
    <PasswordChangeForm busy={busy} setBusy={setBusy} copy={copy} onSuccess={changed}
      cancel={required ? undefined : () => dialog.current?.close()} />
  </WorkspaceDialog>;
}
