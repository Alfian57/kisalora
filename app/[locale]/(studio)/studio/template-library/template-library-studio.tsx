"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { ConfirmationButton } from "@/app/confirmation-button";
import type messages from "@/messages/en.json";
import css from "./template-library-studio.module.css";
import { TemplateLibraryEditDialog, type EditableListing } from "./template-library-edit-dialog";
import { TemplateLibraryPublishDialog } from "./template-library-publish-dialog";
import { BrowseLink } from "@/app/browse-link";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { useClientPagination } from "@/app/use-client-pagination";
import { StudioHubHeader, StudioHubEmpty } from "../hub/studio-hub-ui";
import hub from "../hub/studio-hub-ui.module.css";

type TemplateLibraryCopy = typeof messages.templateLibrary;

type PublicListing = {
  id: string;
  templateId: string;
  title: string;
  summary: string;
  category: string;

  creatorName: string;
  owned: boolean;
};

type PersonalTemplate = {
  id: string;
  name: string;
  category: string;
  publishable: boolean;
};

type MyListing = {
  id: string;
  title: string;
  summary: string;
  category: string;
  status: string;
  moderationNote?: string | null;

  unlockCount: number;
};

function listingStatusLabel(status: string, copy: TemplateLibraryCopy): string {
  if (status === "PENDING_REVIEW") return copy.statusPending;
  if (status === "UNPUBLISHED") return copy.statusUnpublished;
  if (status === "APPROVED") return copy.statusApproved;
  if (status === "REJECTED") return copy.statusRejected;
  return status;
}

export function TemplateLibraryStudio({
  copy,
  locale,
  listings,

  personalTemplates,
  myListings,
  tab,
  search,
  page,
  totalPages,
  total,
  pageSize,
  focusedListing,
}: {
  copy: TemplateLibraryCopy;
  locale: string;
  listings: PublicListing[];

  personalTemplates: PersonalTemplate[];
  myListings: MyListing[];
  tab: "browse" | "mine";
  search: string;
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  focusedListing: boolean;
}) {
  const router = useRouter();
  const { push, replace } = useBrowseUrl();
  const { items: pagedMine, pagination: minePagination } = useClientPagination(myListings, 12);
  const updateSearch = useCallback((value: string) => replace({ q: value || null, listing: null, tab: "browse" }, true), [replace]);
  const pathname = `/${locale}/studio/template-library`;
  const [searchReset, setSearchReset] = useState(0);
  function resetFilters() {
    setSearchReset((value) => value + 1);
    push({ q: null, listing: null }, true);
  }

  const [editingListing, setEditingListing] = useState<EditableListing | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function handleListingStatus(listingId: string, status: "UNPUBLISHED" | "PENDING_REVIEW") {
    if (busyId) return;
    setBusyId(listingId);
    setStatusMessage(null);
    try {
      const response = await fetch(`/api/v1/template-library/listings/${encodeURIComponent(listingId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!response.ok) {
        setStatusMessage(copy.errorGeneric);
        return;
      }
      setStatusMessage(copy.listingUpdatedNotice);
      router.refresh();
    } catch {
      setStatusMessage(copy.errorGeneric);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteListing(listingId: string) {
    if (busyId) return copy.errorGeneric;
    setBusyId(listingId);
    setStatusMessage(null);
    try {
      const response = await fetch(`/api/v1/template-library/listings/${encodeURIComponent(listingId)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        setStatusMessage(copy.errorGeneric);
        return copy.errorGeneric;
      }
      setStatusMessage(copy.listingDeletedNotice);
      router.refresh();
    } catch {
      setStatusMessage(copy.errorGeneric);
      return copy.errorGeneric;
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnlock(item: PublicListing) {
    const listingId = item.id;
    if (busyId) return copy.errorGeneric;
    setBusyId(listingId);
    setStatusMessage(null);
    try {
      const response = await fetch(`/api/v1/template-library/listings/${listingId}/unlock`, {
        method: "POST",
      });
      if (!response.ok) {
        setStatusMessage(copy.errorGeneric);
        return copy.errorGeneric;
      }
      setStatusMessage(copy.unlockedNotice);
      router.refresh();
    } catch {
      setStatusMessage(copy.errorGeneric);
      return copy.errorGeneric;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={css.page}>
      <StudioHubHeader
        title={copy.title}
        description={copy.subtitle}
        actions={<TemplateLibraryPublishDialog
          copy={copy}
          locale={locale}
          personalTemplates={personalTemplates}
          onPublished={() => {
            setStatusMessage(copy.publishedNotice);
            router.push(`${pathname}?tab=mine`);
            router.refresh();
          }}
        />}
      />

      <div className={hub.toolbar}>
        <nav className={hub.filterTabs} aria-label={copy.title}>
          <button type="button" className={hub.filterTab} onClick={() => push({ tab: "browse", listing: null }, true)}
            aria-current={tab === "browse" ? "page" : undefined}>{copy.browseTab}</button>
          <button type="button" className={hub.filterTab} onClick={() => push({ tab: "mine", listing: null }, true)}
            aria-current={tab === "mine" ? "page" : undefined}>{copy.myListingsTab}</button>
        </nav>
        {tab === "browse" && (
          <div className={hub.searchForm}>
            <Icon name="search" size={14} className={hub.searchIcon} />
            <BrowseSearchInput key={searchReset} query={search} onSearch={updateSearch} label={copy.searchPlaceholder} placeholder={copy.searchPlaceholder} />
          </div>
        )}
      </div>

      {statusMessage && <p className={css.notice} role="status">{statusMessage}</p>}

      {tab === "browse" ? (
        <section className={css.section} aria-label={copy.browseTab}>
          {focusedListing && <BrowseLink changes={{ listing: null }} resetCursor className={css.backLink}><Icon name="chevronLeft" size={14} />{copy.browseTab}</BrowseLink>}
          {listings.length === 0 ? (
            <StudioHubEmpty
              icon={search || focusedListing ? "search" : "layers"}
              title={search || focusedListing ? copy.empty : copy.emptyCatalogTitle}
              description={search || focusedListing ? undefined : copy.emptyCatalogDescription}
              action={search || focusedListing ? <button type="button" className={css.secondaryButton} onClick={resetFilters}>{copy.resetFilters}</button> : undefined}
            />
          ) : (
            <div className={css.listingGrid}>
              {listings.map((item) => (
                <article id={`listing-${item.id}`} key={item.id} className={css.listingCard}>
                  <div className={css.listingTopline}>
                    <span className={css.category}>{item.category}</span>
                    <strong className={css.price}>{copy.freeLabel}</strong>
                  </div>
                  <div className={css.listingCopy}>
                    <h3>{item.title}</h3>
                    {item.summary && <p>{item.summary}</p>}
                  </div>
                  <div className={css.listingFooter}>
                    <span className={css.seller}>{item.creatorName}</span>
                    {item.owned ? (
                      <Link className={css.primaryButton} href={`/${locale}/studio?templateId=${item.templateId}`}>
                        {copy.useTemplateButton}
                      </Link>
                    ) : (
                      <button
                          type="button"
                          className={css.primaryButton}
                          disabled={Boolean(busyId)}
                          onClick={() => void handleUnlock(item)}
                        >
                          {copy.unlockButton}
                        </button>

                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          {!focusedListing && (
            <StudioPagination
              page={page}
              totalPages={totalPages}
              total={total}
              pageSize={pageSize}
              itemCount={listings.length}
            />
          )}
        </section>
      ) : (
        <section className={css.section} aria-label={copy.myListingsTab}>
          {myListings.length === 0 ? (
            <StudioHubEmpty icon="layers" title={copy.emptyMineTitle} description={copy.emptyMineDescription} />
          ) : (
            <>
              <div className={css.myListings}>
                {pagedMine.map((item) => (
                  <article className={css.myListing} key={item.id}>
                    <div className={css.myListingName}>
                      <strong>{item.title}</strong>
                      <span className={css.listingStatus} data-status={item.status}>{listingStatusLabel(item.status, copy)}</span>
                    </div>
                    {item.moderationNote && (
                      <p className={css.notice} role="status">
                        {copy.moderationNoteLabel}: {item.moderationNote}
                      </p>
                    )}
                    <div className={css.myListingStats}>
                      <span>{copy.freeLabel}</span>
                      <span>{copy.unlockCountLabel}: {item.unlockCount}</span>
                    </div>
                    <div className={css.myListingStats}>
                      <button
                        type="button"
                        className={css.secondaryButton}
                        disabled={Boolean(busyId)}
                        onClick={() => setEditingListing({
                          id: item.id,
                          title: item.title,
                          summary: item.summary,
                          category: item.category,

                        })}
                      >
                        {copy.editListingAction}
                      </button>
                      {item.status === "APPROVED" && (
                        <button
                          type="button"
                          className={css.secondaryButton}
                          disabled={Boolean(busyId)}
                          onClick={() => void handleListingStatus(item.id, "UNPUBLISHED")}
                        >
                          {copy.unpublishAction}
                        </button>
                      )}
                      {(item.status === "REJECTED" || item.status === "UNPUBLISHED") && (
                        <button
                          type="button"
                          className={css.primaryButton}
                          disabled={Boolean(busyId)}
                          onClick={() => void handleListingStatus(item.id, "PENDING_REVIEW")}
                        >
                          {copy.resubmitAction}
                        </button>
                      )}
                      {item.unlockCount === 0 && (
                        <ConfirmationButton
                          className={css.secondaryButton}
                          disabled={Boolean(busyId)}
                          destructive
                          label={copy.deleteListingAction}
                          message={copy.deleteListingConfirm}
                          subject={item.title}
                          onConfirm={() => handleDeleteListing(item.id)}
                        />
                      )}
                    </div>
                  </article>
                ))}
              </div>
              <TemplateLibraryEditDialog
                listing={editingListing}
                copy={copy}
                onClose={() => setEditingListing(null)}
                onSaved={() => {
                  setStatusMessage(copy.listingUpdatedNotice);
                  router.refresh();
                }}
              />
              <StudioPagination
                local
                page={minePagination.page}
                totalPages={minePagination.totalPages}
                total={minePagination.total}
                pageSize={minePagination.pageSize}
                itemCount={pagedMine.length}
              />
            </>
          )}
        </section>
      )}

    </div>
  );
}
