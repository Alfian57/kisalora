"use client";

import { useEffect, useRef, useState } from "react";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import workspace from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import type { TemplateLibraryTemplatePreview } from "@/modules/template-library/origin-guard";
import type { TemplateOrigin, TemplateStats } from "@/modules/universe/template-contracts";
import { AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

type TemplateLibraryCopy = typeof messages.templateLibrary;

export type ModerationItem = {
  id: string;
  templateId: string;
  templateName: string;
  sourceTemplateOrigin: TemplateOrigin;
  title: string;
  summary: string;
  category: string;
  genre: string;
  status: string;
  moderationNote: string | null;
  stats: TemplateStats;
  preview: TemplateLibraryTemplatePreview;
  creatorEmail: string;
  creatorName: string;
};

export function originLabel(origin: TemplateOrigin, copy: TemplateLibraryCopy): string {
  switch (origin) {
    case "verdant":
      return copy.originVerdant;
    case "global_template":
      return copy.originGlobal;
    case "community_template":
      return copy.originTemplateLibrary;
    default:
      return copy.originOriginal;
  }
}

export function TemplateLibraryInspectDialog({
  item,
  copy,
  busy,
  onClose,
  onDecide,
}: {
  item: ModerationItem | null;
  copy: TemplateLibraryCopy;
  busy: boolean;
  onClose: () => void;
  onDecide: (id: string, decision: "approve" | "reject" | "unpublish", note?: string) => Promise<boolean>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState(item?.moderationNote ?? "");

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (item) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [item]);

  const derived = Boolean(item && item.sourceTemplateOrigin !== "original");

  return (
    <WorkspaceDialog
      ref={dialogRef}
      wide
      busy={busy}
      title={copy.inspectDialogTitle}
      description={item ? item.title : undefined}
      onClose={onClose}
    >
      {item && (
        <div className={styles.templateLibraryInspectBody}>
          {derived && (
            <p className={styles.error} role="alert">
              {copy.derivedOriginWarning}
            </p>
          )}

          <dl className={styles.templateLibraryInspectMeta}>
            <div>
              <dt>{copy.inspectSellerLabel}</dt>
              <dd>{item.creatorName} ({item.creatorEmail})</dd>
            </div>
            <div>
              <dt>{copy.inspectTemplateNameLabel}</dt>
              <dd>{item.templateName}</dd>
            </div>
            <div>
              <dt>{copy.inspectOriginLabel}</dt>
              <dd>
                <AdminStatus tone={derived ? "danger" : "success"}>
                  {originLabel(item.sourceTemplateOrigin, copy)}
                </AdminStatus>
              </dd>
            </div>
            <div>
              <dt>{copy.categoryLabel}</dt>
              <dd>{item.category}{item.genre ? ` · ${item.genre}` : ""}</dd>
            </div>
          </dl>

          {item.summary && (
            <div className={styles.templateLibraryInspectSection}>
              <strong>{copy.inspectSummaryLabel}</strong>
              <p className={styles.mutedBlock}>{item.summary}</p>
            </div>
          )}

          <div className={styles.templateLibraryInspectGrid}>
            <div className={styles.templateLibraryInspectSection}>
              <strong>{copy.inspectCharactersLabel} ({item.stats.characters})</strong>
              {item.preview.characters.length > 0 ? (
                <ul className={styles.templateLibraryPreviewList}>
                  {item.preview.characters.map((name, idx) => <li key={`${name}-${idx}`}>{name}</li>)}
                </ul>
              ) : (
                <p className={styles.mutedBlock}>{copy.inspectEmptySection}</p>
              )}
            </div>

            <div className={styles.templateLibraryInspectSection}>
              <strong>{copy.inspectLocationsLabel} ({item.stats.locations})</strong>
              {item.preview.locations.length > 0 ? (
                <ul className={styles.templateLibraryPreviewList}>
                  {item.preview.locations.map((name, idx) => <li key={`${name}-${idx}`}>{name}</li>)}
                </ul>
              ) : (
                <p className={styles.mutedBlock}>{copy.inspectEmptySection}</p>
              )}
            </div>

            <div className={styles.templateLibraryInspectSection}>
              <strong>{copy.inspectWorldLabel} ({item.stats.worldRecords})</strong>
              {item.preview.worldRecords.length > 0 ? (
                <ul className={styles.templateLibraryPreviewList}>
                  {item.preview.worldRecords.map((rec, idx) => (
                    <li key={`${rec.title}-${idx}`}>{rec.title} ({rec.kind})</li>
                  ))}
                </ul>
              ) : (
                <p className={styles.mutedBlock}>{copy.inspectEmptySection}</p>
              )}
            </div>

            <div className={styles.templateLibraryInspectSection}>
              <strong>{copy.inspectStoriesLabel} ({item.stats.stories})</strong>
              {item.preview.stories.length > 0 ? (
                <ul className={styles.templateLibraryPreviewList}>
                  {item.preview.stories.map((st, idx) => (
                    <li key={`${st.title}-${idx}`}>{st.title} ({st.sceneCount}/{st.shotCount})</li>
                  ))}
                </ul>
              ) : (
                <p className={styles.mutedBlock}>{copy.inspectEmptySection}</p>
              )}
            </div>
          </div>

          <div className={styles.templateLibraryInspectSection}>
            <strong>{copy.inspectAssetsLabel} ({item.stats.assets})</strong>
            {item.preview.assets.length > 0 ? (
              <ul className={styles.templateLibraryPreviewList}>
                {item.preview.assets.map((asset, idx) => (
                  <li key={`${asset.title}-${idx}`}>
                    {asset.title} [{asset.assetType}]
                    {asset.tags.length > 0 ? ` · ${asset.tags.join(", ")}` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.mutedBlock}>{copy.inspectEmptySection}</p>
            )}
          </div>

          <label className={styles.templateLibraryNoteField}>
            <span>{copy.moderationNoteLabel}</span>
            <textarea
              rows={2}
              maxLength={500}
              value={note}
              placeholder={copy.moderationNotePlaceholder}
              onChange={(event) => setNote(event.target.value)}
              disabled={busy}
            />
          </label>

          <div className={styles.templateLibraryActions}>
            <button
              type="button"
              className={workspace.primary}
              disabled={busy}
              onClick={() => void onDecide(item.id, "approve", note.trim() || undefined).then((ok) => { if (ok) onClose(); })}
            >
              {copy.approveAction}
            </button>
            <button
              type="button"
              className={workspace.secondary}
              disabled={busy}
              onClick={() => void onDecide(item.id, "reject", note.trim() || undefined).then((ok) => { if (ok) onClose(); })}
            >
              {copy.rejectAction}
            </button>
            <button
              type="button"
              className={workspace.secondary}
              disabled={busy}
              onClick={() => void onDecide(item.id, "unpublish", note.trim() || undefined).then((ok) => { if (ok) onClose(); })}
            >
              {copy.unpublishAction}
            </button>
          </div>
        </div>
      )}
    </WorkspaceDialog>
  );
}
