"use client";

import { useEffect } from "react";

export type EditorSaveShortcutOptions = {
  enabled?: boolean;
  dirty: boolean;
  saving?: boolean;
  onSave: () => void;
};

export function useEditorSaveShortcut({
  enabled = true,
  dirty,
  saving = false,
  onSave,
}: EditorSaveShortcutOptions) {
  useEffect(() => {
    if (!enabled) return;
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (dirty && !saving) {
          onSave();
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dirty, enabled, onSave, saving]);
}
