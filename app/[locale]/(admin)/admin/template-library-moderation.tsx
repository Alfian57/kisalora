"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { BrowseLink } from "@/app/browse-link";
import { StudioPagination } from "@/app/studio-pagination";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import { TemplateLibraryInspectDialog, originLabel, type ModerationItem } from "./template-library-inspect-dialog";
import styles from "./admin.module.css";

type TemplateLibraryCopy = typeof messages.templateLibrary;

function listingStatusTone(status: string): "success" | "warning" | "danger" | "neutral" {
  const upper = status.toUpperCase();
  if (upper === "PUBLISHED" || upper === "APPROVED") return "success";
  if (upper === "PENDING_REVIEW" || upper === "PENDING") return "warning";
  if (upper === "REJECTED") return "danger";
  return "neutral";
}

function listingStatusLabel(status: string, copy: TemplateLibraryCopy): string {
  switch (status.toUpperCase()) {
    case "APPROVED":
    case "PUBLISHED":
      return copy.statusApproved;
    case "PENDING_REVIEW":
    case "PENDING":
      return copy.statusPending;
    case "REJECTED":
      return copy.statusRejected;
    case "UNPUBLISHED":
      return copy.statusUnpublished;
    default:
      return status;
  }
}

export function TemplateLibraryModeration({
  copy,
  items,
  pagination,
  pendingOnly,
}: {
  copy: TemplateLibraryCopy;
  items: ModerationItem[];
  pagination: { page: number; totalPages: number; total: number; limit: number };
  pendingOnly: boolean;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState<ModerationItem | null>(null);

  async function decide(id: string, decision: "approve" | "reject" | "unpublish", note?: string): Promise<boolean> {
    setBusyId(id);
    setFeedback(null);
    try {
      const response = await fetch(`/api/v1/admin/template-library/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(note ? { decision, note } : { decision }),
      });
      if (!response.ok) {
        setFeedback(copy.errorGeneric);
        notifyError(copy.errorGeneric);
        return false;
      }
      notifySuccess(
        decision === "approve"
          ? copy.approveAction
          : decision === "reject"
            ? copy.rejectAction
            : copy.unpublishAction,
      );
      router.refresh();
      return true;
    } catch {
      setFeedback(copy.errorGeneric);
      notifyError(copy.errorGeneric);
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="template-library-moderation-title" className={styles.sectionStack}>
      <header className={styles.toolbarRow}>
        <h2 id="template-library-moderation-title" className={styles.sectionTitle}>
          {copy.moderationTitle}
        </h2>
        <div className={styles.reviewTabs} role="navigation" aria-label={copy.moderationTitle}>
          <BrowseLink
            changes={{ templateLibraryStatus: null, templateLibraryPage: null }}
            aria-current={pendingOnly ? "page" : undefined}
          >
            {copy.pendingOnly}
          </BrowseLink>
          <BrowseLink
            changes={{ templateLibraryStatus: "all", templateLibraryPage: null }}
            aria-current={!pendingOnly ? "page" : undefined}
          >
            {copy.allListings}
          </BrowseLink>
        </div>
      </header>

      {feedback && <p role="alert" className={styles.error}>{feedback}</p>}

      {items.length === 0 ? (
        <AdminEmpty icon="folder" title={copy.empty} />
      ) : (
        <ul className={styles.templateLibraryList}>
          {items.map((item) => (
            <li key={item.id} className={styles.templateLibraryRow}>
              <div className={styles.templateLibraryInfo}>
                <div className={styles.templateLibraryTitleRow}>
                  <strong>{item.title}</strong>
                  <AdminStatus tone={listingStatusTone(item.status)}>{listingStatusLabel(item.status, copy)}</AdminStatus>
                  <AdminStatus tone={item.sourceTemplateOrigin === "original" ? "success" : "danger"}>
                    {originLabel(item.sourceTemplateOrigin, copy)}
                  </AdminStatus>
                </div>
                <p className={styles.mutedBlock}>
                  {item.creatorEmail} · {item.category}{item.genre ? ` · ${item.genre}` : ""}
                </p>
                {item.summary && <p className={styles.mutedBlock}>{item.summary}</p>}
                <p className={styles.mutedBlock}>
                  {copy.inspectCharactersLabel}: {item.stats.characters} · {copy.inspectLocationsLabel}: {item.stats.locations} · {copy.inspectWorldLabel}: {item.stats.worldRecords} · {copy.inspectStoriesLabel}: {item.stats.stories} · {copy.inspectAssetsLabel}: {item.stats.assets}
                </p>
              </div>
              <div className={styles.templateLibraryActions}>
                <button
                  type="button"
                  className={workspace.secondary}
                  disabled={busyId === item.id}
                  onClick={() => setInspecting(item)}
                >
                  {copy.inspectAction}
                </button>
                <button
                  type="button"
                  className={workspace.primary}
                  disabled={busyId === item.id}
                  onClick={() => void decide(item.id, "approve")}
                >
                  {copy.approveAction}
                </button>
                <button
                  type="button"
                  className={workspace.secondary}
                  disabled={busyId === item.id}
                  onClick={() => void decide(item.id, "reject")}
                >
                  {copy.rejectAction}
                </button>
                <button
                  type="button"
                  className={workspace.secondary}
                  disabled={busyId === item.id}
                  onClick={() => void decide(item.id, "unpublish")}
                >
                  {copy.unpublishAction}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <TemplateLibraryInspectDialog
        key={inspecting?.id ?? "closed"}
        item={inspecting}
        copy={copy}
        busy={Boolean(inspecting && busyId === inspecting.id)}
        onClose={() => setInspecting(null)}
        onDecide={decide}
      />

      <StudioPagination
        paramName="templateLibraryPage"
        page={pagination.page}
        totalPages={pagination.totalPages}
        total={pagination.total}
        pageSize={pagination.limit}
        itemCount={items.length}
      />
    </section>
  );
}
