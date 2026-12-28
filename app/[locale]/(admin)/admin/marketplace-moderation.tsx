"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { BrowseLink } from "@/app/browse-link";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

type MarketplaceCopy = typeof messages.marketplace;

type ModerationItem = {
  id: string;
  title: string;
  summary: string;
  category: string;
  priceCredits: number;
  status: string;
  sellerEmail: string;
};

function listingStatusTone(status: string): "success" | "warning" | "danger" | "neutral" {
  if (status === "published" || status === "approved") return "success";
  if (status === "pending_review" || status === "pending") return "warning";
  if (status === "rejected") return "danger";
  return "neutral";
}

export function MarketplaceModeration({
  copy,
  items,
  marketplacePage,
  pendingOnly,
  hasMore,
}: {
  copy: MarketplaceCopy;
  items: ModerationItem[];
  marketplacePage: number;
  pendingOnly: boolean;
  hasMore: boolean;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function decide(id: string, decision: "approve" | "reject" | "unpublish") {
    setBusyId(id);
    setFeedback(null);
    try {
      const response = await fetch(`/api/v1/admin/marketplace/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!response.ok) {
        setFeedback(copy.errorGeneric);
        notifyError(copy.errorGeneric);
        return;
      }
      notifySuccess(
        decision === "approve"
          ? copy.approveAction
          : decision === "reject"
            ? copy.rejectAction
            : copy.unpublishAction,
      );
      router.refresh();
    } catch {
      setFeedback(copy.errorGeneric);
      notifyError(copy.errorGeneric);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="marketplace-moderation-title" className={styles.sectionStack}>
      <header className={styles.toolbarRow}>
        <h2 id="marketplace-moderation-title" className={styles.sectionTitle}>
          {copy.moderationTitle}
        </h2>
        <div className={styles.reviewTabs} role="navigation" aria-label={copy.moderationTitle}>
          <BrowseLink
            changes={{ marketplaceStatus: null, marketplacePage: null }}
            aria-current={pendingOnly ? "page" : undefined}
          >
            {copy.pendingOnly}
          </BrowseLink>
          <BrowseLink
            changes={{ marketplaceStatus: "all", marketplacePage: null }}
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
        <ul className={styles.marketplaceList}>
          {items.map((item) => (
            <li key={item.id} className={styles.marketplaceRow}>
              <div className={styles.marketplaceInfo}>
                <div className={styles.marketplaceTitleRow}>
                  <strong>{item.title}</strong>
                  <AdminStatus tone={listingStatusTone(item.status)}>{item.status}</AdminStatus>
                </div>
                <p className={styles.mutedBlock}>
                  {item.sellerEmail} · {item.category} · {item.priceCredits} {copy.creditsUnit}
                </p>
              </div>
              <div className={styles.marketplaceActions}>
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

      {(marketplacePage > 1 || hasMore) && (
        <nav className={styles.directoryPagination} aria-label={copy.moderationTitle}>
          {marketplacePage > 1 && (
            <BrowseLink
              className={workspace.secondary}
              changes={{
                marketplacePage: marketplacePage - 1 > 1 ? String(marketplacePage - 1) : null,
                marketplaceStatus: pendingOnly ? null : "all",
              }}
            >
              {copy.previousPage}
            </BrowseLink>
          )}
          {hasMore && (
            <BrowseLink
              className={workspace.secondary}
              changes={{
                marketplacePage: String(marketplacePage + 1),
                marketplaceStatus: pendingOnly ? null : "all",
              }}
            >
              {copy.nextPage}
            </BrowseLink>
          )}
        </nav>
      )}
    </section>
  );
}
