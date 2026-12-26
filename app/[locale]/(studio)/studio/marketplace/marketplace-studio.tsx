"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { useState } from "react";
import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";

type MarketplaceCopy = typeof messages.marketplace;

type PublicListing = {
  id: string;
  templateId: string;
  title: string;
  summary: string;
  category: string;
  priceCredits: number;
  sellerName: string;
  owned: boolean;
};

type PersonalTemplate = {
  id: string;
  name: string;
  category: string;
};

type MyListing = {
  id: string;
  title: string;
  status: string;
  priceCredits: number;
  purchaseCount: number;
};

export function MarketplaceStudio({
  copy,
  locale,
  listings,
  eligibleCredits,
  personalTemplates,
  myListings,
}: {
  copy: MarketplaceCopy;
  locale: string;
  listings: PublicListing[];
  eligibleCredits: number;
  personalTemplates: PersonalTemplate[];
  myListings: MyListing[];
}) {
  const router = useRouter();
  const [templateId, setTemplateId] = useState(personalTemplates[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState("general");
  const [priceCredits, setPriceCredits] = useState(0);
  const [purchase, setPurchase] = useState<PublicListing | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function handlePublish(event: React.FormEvent) {
    event.preventDefault();
    if (!templateId || !title.trim()) return;
    setBusyId("publish");
    setStatusMessage(null);
    try {
      const response = await fetch("/api/v1/marketplace/listings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          templateId,
          title: title.trim(),
          summary: summary.trim(),
          category: category.trim() || "general",
          priceCredits: Math.max(0, Math.min(2000, Math.round(priceCredits))),
        }),
      });
      if (!response.ok) {
        setStatusMessage(copy.errorGeneric);
        return;
      }
      setTitle("");
      setSummary("");
      setStatusMessage(copy.publishedNotice);
      router.refresh();
    } catch {
      setStatusMessage(copy.errorGeneric);
    } finally {
      setBusyId(null);
    }
  }

  async function handlePurchase(item: PublicListing) {
    const listingId = item.id;
    if (busyId || item.priceCredits > eligibleCredits) return copy.errorGeneric;
    setBusyId(listingId);
    setStatusMessage(null);
    try {
      const response = await fetch(`/api/v1/marketplace/listings/${listingId}/purchase`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `mkt-${listingId}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ expectedPriceCredits: item.priceCredits }),
      });
      if (!response.ok) {
        setStatusMessage(copy.errorGeneric);
        return copy.errorGeneric;
      }
      setStatusMessage(copy.purchasedNotice);
      router.refresh();
    } catch {
      setStatusMessage(copy.errorGeneric);
      return copy.errorGeneric;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div style={{ display: "grid", gap: "1.5rem" }}>
      {purchase && <ConfirmationDialog title={copy.purchaseButton} label={copy.purchaseButton}
        message={`${copy.priceReview} ${purchase.priceCredits} ${copy.creditsUnit} · ${copy.eligibleBalance} ${eligibleCredits} · ${copy.remainingBalance} ${eligibleCredits - purchase.priceCredits}`}
        subject={purchase.title} onConfirm={() => handlePurchase(purchase)} onClose={() => setPurchase(null)} />}
      {statusMessage ? <p role="status" className={styles.panel} style={{ margin: 0 }}>{statusMessage}</p> : null}

      <section style={{ display: "grid", gap: "0.75rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.1rem" }}>{copy.browseTab}</h2>
        {listings.length === 0 ? (
          <p className={styles.panel} style={{ margin: 0, opacity: 0.8 }}>{copy.empty}</p>
        ) : (
          <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fill, minmax(17rem, 1fr))" }}>
            {listings.map((item) => (
              <article id={`listing-${item.id}`} key={item.id} className={styles.panel} style={{ display: "grid", gap: "0.5rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                  <strong>{item.title}</strong>
                  <span>{item.priceCredits === 0 ? copy.freeLabel : `${item.priceCredits} ${copy.creditsUnit}`}</span>
                </div>
                <p style={{ margin: 0, fontSize: "0.86rem", opacity: 0.82 }}>{item.summary}</p>
                <small style={{ opacity: 0.72 }}>{item.sellerName} · {item.category}</small>
                <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.25rem" }}>
                  {item.owned ? (
                    <Link className={styles.primary} href={`/${locale}/studio/universes/new?templateId=${item.templateId}`}>
                      {copy.useTemplateButton}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={Boolean(busyId) || item.priceCredits > eligibleCredits}
                      onClick={() => item.priceCredits ? setPurchase(item) : void handlePurchase(item)}
                    >
                      {copy.purchaseButton}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className={styles.panel} style={{ display: "grid", gap: "0.85rem", maxWidth: "38rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{copy.publishTitle}</h2>
        <form onSubmit={handlePublish} style={{ display: "grid", gap: "0.65rem" }}>
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
            <span>{copy.templateLabel}</span>
            <select
              className={styles.input}
              value={templateId}
              onChange={(event) => setTemplateId(event.target.value)}
            >
              {personalTemplates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
              ))}
            </select>
          </label>
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
            <span>{copy.titleLabel}</span>
            <input
              type="text"
              className={styles.input}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
            />
          </label>
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
            <span>{copy.summaryLabel}</span>
            <textarea
              className={styles.input}
              rows={2}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
            />
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
              <span>{copy.categoryLabel}</span>
              <input
                type="text"
                className={styles.input}
                value={category}
                onChange={(event) => setCategory(event.target.value)}
              />
            </label>
            <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
              <span>{copy.priceLabel}</span>
              <input
                type="number"
                min={0}
                max={2000}
                className={styles.input}
                value={priceCredits}
                onChange={(event) => setPriceCredits(Number(event.target.value) || 0)}
              />
            </label>
          </div>
          <div>
            <button type="submit" className={styles.primary} disabled={busyId === "publish" || !templateId}>
              {copy.publishButton}
            </button>
          </div>
        </form>
      </section>

      {myListings.length > 0 && (
        <section className={styles.panel} style={{ display: "grid", gap: "0.5rem" }}>
          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{copy.myListingsTab}</h2>
          <ul style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.35rem", fontSize: "0.88rem" }}>
            {myListings.map((item) => (
              <li key={item.id}>
                <strong>{item.title}</strong> · {item.status} · {item.priceCredits} {copy.creditsUnit} ({item.purchaseCount})
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
