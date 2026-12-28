"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";

type Props = Omit<ComponentProps<typeof WorkspaceDialog>, "ref" | "onClose"> & {
  open: boolean;
  onClose: () => void;
};

export function StudioActionDialog({ open, onClose, ...props }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return <WorkspaceDialog {...props} ref={ref} onClose={onClose} />;
}
