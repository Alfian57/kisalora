"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import dialogs from "@/app/dialog.module.css";
import { FieldCaption } from "@/app/form-fields";
import ui from "@/app/workspace.module.css";
import { notifyError } from "@/lib/ui/toast";
import type { ProjectHubData } from "@/modules/universe/hub";
import type { ProjectPreferenceInput } from "@/modules/universe/preferences";
import { requestError } from "../studio-actions";
import { WorkspaceDialog } from "@/app/workspace-dialog";

type Folder = ProjectHubData["folders"][number];
export type FolderAction =
  | { action: "createFolder" }
  | { action: "renameFolder" | "deleteFolder"; folder: Folder }
  | { action: "move"; project: { id: string; name: string; folderId: string | null } };

async function updatePreferences(id: string, input: ProjectPreferenceInput) {
  const response = await fetch(`/api/v1/universes/${id}/preferences`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Preferences were not saved.");
}

export function usePreferences() {
  const t = useTranslations("studio");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return { busy, save: async (id: string, input: ProjectPreferenceInput) => {
    if (busy) return;
    setBusy(true);
    try {
      await updatePreferences(id, input);
      router.refresh();
    } catch {
      notifyError(t("unavailable"));
    } finally {
      setBusy(false);
    }
  } };
}

export function FolderDialog({ current, folders, close }: {
  current: FolderAction;
  folders: Folder[];
  close: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const t = useTranslations("hub");
  const d = useTranslations("dialogs");
  const removing = current.action === "deleteFolder";
  const moving = current.action === "move";
  const folder = "folder" in current ? current.folder : null;

  useEffect(() => { dialog.current?.showModal(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      if (current.action === "move") {
        await updatePreferences(current.project.id, { folderId: String(fields.get("folder") || "") || null });
      } else {
        const path = "/api/v1/me/project-folders" + (folder ? `/${folder.id}` : "");
        const response = await fetch(path, {
          method: removing ? "DELETE" : folder ? "PATCH" : "POST",
          ...(!removing && { headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: fields.get("name") }) }),
        });
        if (!response.ok) {
          setError((await requestError(response)) === "FOLDER_EXISTS" ? t("folderExists") : d("failed"));
          return;
        }
      }
      dialog.current?.close();
      router.refresh();
    } catch {
      setError(d("failed"));
    } finally {
      setBusy(false);
    }
  }
  return <WorkspaceDialog ref={dialog} onClose={close} title={t(current.action)} busy={busy}
    description={removing ? <>{t("deleteNote")}<strong className={dialogs.subject}>{folder?.name}</strong></>
      : moving ? current.project.name : t("privateFolders")}>
    <form className={`${ui.form} ${ui.section}`} onSubmit={submit}>
      {moving ? <label><FieldCaption>{t("folderLabel")}</FieldCaption>
        <select name="folder" defaultValue={current.project.folderId ?? ""} autoFocus>
          <option value="">{t("unfiled")}</option>
          {folders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label> : !removing && <label><FieldCaption required>{t("folderLabel")}</FieldCaption>
        <input autoFocus required pattern=".*\S.*" maxLength={80} name="name" placeholder={t("folderHint")} defaultValue={folder?.name} />
      </label>}
      {error && <p className={dialogs.error} role="alert">{error}</p>}
      <div className={dialogs.actions}>
        <button type="button" autoFocus={removing} disabled={busy} className={ui.secondary}
          onClick={() => dialog.current?.close()}>{d("cancel")}</button>
        <button type="submit" disabled={busy} className={removing ? `${ui.danger} ${dialogs.destructive}` : ui.primary}>
          {busy ? d("working") : removing ? t("deleteFolder") : folder || moving ? t("save") : t("create")}
        </button>
      </div>
    </form>
  </WorkspaceDialog>;
}
