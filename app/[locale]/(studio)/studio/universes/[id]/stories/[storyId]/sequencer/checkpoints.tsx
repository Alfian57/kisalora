import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { z } from "zod";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { FieldCaption } from "@/app/form-fields";
import { checkpointInfo, timelineInput, type Checkpoint } from "@/modules/timeline/contracts";
import type { TimelineState } from "./use-timeline";
import { requestData, RequestError } from "./requests";
import { Modal, Tool } from "./controls";
import styles from "./editor.module.css";

type Selection = { checkpoint: Checkpoint; remove: boolean };

export function Checkpoints({ timeline, max, close }: { timeline: TimelineState; max: number; close: () => void }) {
  const t = useTranslations("editor");
  const locale = useLocale();
  const [name, setName] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { checkpoints, setCheckpoints, flush } = timeline;
  const base = timeline.url + "/checkpoints";

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (selection?.remove) {
        const id = selection.checkpoint.id;
        await requestData(`${base}/${id}`, z.object({ id: z.uuid() }), "DELETE");
        setCheckpoints((entries) => entries.filter((entry) => entry.id !== id));
        setSelection(null);
        return;
      }
      const saved = await flush();
      if (!saved) { setError(t("saveError")); return; }
      const { revision } = saved;
      if (selection) {
        const result = await requestData(`${base}/${selection.checkpoint.id}/restore`, timelineInput, "POST", { revision });
        timeline.restore(result);
        close();
      } else {
        const checkpoint = await requestData(base, checkpointInfo, "POST", { revision, name });
        setCheckpoints((entries) => [checkpoint, ...entries]);
        setName("");
      }
    } catch (error) {
      setError(t(error instanceof RequestError && error.status === 409 ? "conflict" : "error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={t("history")} close={close} busy={busy}>
      {selection ? <>
        <p>{t(selection.remove ? "deleteVersionInfo" : "restoreInfo", { name: selection.checkpoint.name })}</p>
        <div className={styles.modalActions}>
          <button disabled={busy} onClick={() => setSelection(null)}>{t("cancel")}</button>
          <button className={styles.primary} disabled={busy} onClick={submit}>{t("confirm")}</button>
        </div>
      </> : <>
        <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label><FieldCaption required>{t("checkpoint")}</FieldCaption>
            <input value={name} required maxLength={80} disabled={busy} placeholder={t("checkpointPlaceholder")} onChange={(event) => setName(event.target.value)} />
          </label>
          <div className={styles.row}>
            <span>{t("versions", { used: checkpoints.length, max })}</span>
            <button className={styles.primary} type="submit" disabled={busy || checkpoints.length >= max || !name.trim()}>
              {t("saveCheckpoint")}
            </button>
          </div>
        </form>
        {!checkpoints.length && (
          <StudioHubEmpty embedded headingLevel={3} icon="bookmark" title={t("history")} description={t("checkpointPlaceholder")} />
        )}
        <ul className={styles.history}>
          {checkpoints.map((checkpoint) => <li key={checkpoint.id}>
            <div><strong>{checkpoint.name}</strong>
              <span>v{checkpoint.revision} · {new Date(checkpoint.createdAt).toLocaleString(locale)}</span></div>
            <Tool name="history" label={t("restore", { name: checkpoint.name })} disabled={busy}
              onClick={() => setSelection({ checkpoint, remove: false })} />
            <Tool name="trash" label={t("deleteVersion", { name: checkpoint.name })} disabled={busy}
              onClick={() => setSelection({ checkpoint, remove: true })} />
          </li>)}
        </ul>
      </>}
      {busy && <p role="status">{t("pending")}</p>}
      {error && <p role="alert" className={styles.warning}>{error}</p>}
    </Modal>
  );
}
