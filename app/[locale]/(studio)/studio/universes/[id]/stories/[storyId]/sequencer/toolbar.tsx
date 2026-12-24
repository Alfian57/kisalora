import { useTranslations } from "next-intl";
import { Tool } from "./controls";
import { EpisodeSwitcher } from "./episode-switcher";
import type { TimelineState } from "./use-timeline";
import type { useLayout } from "./layout-controls";
import type { useJobs } from "./export";
import type { DialogKind, EditorProps } from "./editor-types";
import styles from "./editor.module.css";

export function Toolbar({ project, layout, timeline, open, onOpenHistory, historyActive, canEdit, jobs }: {
  project: EditorProps; layout: ReturnType<typeof useLayout>; timeline: TimelineState; open: (kind: DialogKind) => void;
  onOpenHistory: () => void; historyActive: boolean; canEdit: boolean; jobs: ReturnType<typeof useJobs>;
}) {
  const t = useTranslations("editor");
  const { status, flush } = timeline;
  return (
    <>
      <header className={styles.toolbar} data-tour="sequencer-toolbar">
        <EpisodeSwitcher project={project} timeline={timeline} />
        <i />
        <Tool name="undo" label={t("undo")} disabled={!timeline.undo} onClick={timeline.undo} />
        <Tool name="redo" label={t("redo")} disabled={!timeline.redo} onClick={timeline.redo} />
        <Tool name="history" label={t("history")} active={historyActive} onClick={onOpenHistory} />
        <Tool name="keyboard" label={t("shortcuts")} className={styles.optional} onClick={() => open("shortcuts")} />
        <Tool name="panel" label={t("resetLayout")} onClick={layout.reset} />
        <span className={styles.spacer} />
        {canEdit ? <Tool name={status === "saved" ? "check" : "save"} label={t("save")}
          disabled={status === "saved" || status === "saving" || status === "conflict" || status === "recovery"}
          className={styles.save} onClick={() => void flush()}>
          <span aria-live="polite">{t(status === "saved" ? "saved" : status === "saving" ? "saving" : "dirty")}</span>
        </Tool> : <span className={styles.optional}>{t("readOnly")}</span>}
        <Tool name="download" text className={styles.primary} label={t("export")} onClick={() => open("export")}>
          {jobs.status && <small role="status">{t(jobs.status)}</small>}
        </Tool>
      </header>
      {(status === "conflict" || status === "recovery") && (
        <div className={styles.alert} role="alert">
          {t(status)}
          <button onClick={() => void timeline.resolve(false)}>{t("useServer")}</button>
          <button onClick={() => void timeline.resolve(true)}>{t(status === "recovery" ? "recover" : "useMine")}</button>
        </div>
      )}
      {(status === "offline" || status === "saveError") && <div className={styles.alert} role="alert">
        {t(status)}<button onClick={() => void flush()}>{t("retry")}</button>
      </div>}
    </>
  );
}
