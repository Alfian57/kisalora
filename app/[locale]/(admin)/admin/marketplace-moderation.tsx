"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";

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

export function MarketplaceModeration({
  copy,
  items,
}: {
  copy: MarketplaceCopy;
  items: ModerationItem[];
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
        return;
      }
      router.refresh();
    } catch {
      setFeedback(copy.errorGeneric);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className={workspace.panel} style={{ display: "grid", gap: "0.75rem" }}>
      <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{copy.moderationTitle}</h2>
      {feedback ? <p role="alert" style={{ margin: 0 }}>{feedback}</p> : null}
      {items.length === 0 ? (
        <p style={{ margin: 0, opacity: 0.78 }}>{copy.empty}</p>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: "0.75rem" }}>
          {items.map((item) => (
            <li
              key={item.id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "1rem",
                flexWrap: "wrap",
                paddingTop: "0.5rem",
                borderTop: "1px solid rgba(255,255,255,0.08)",
              }}
            >
              <div>
                <strong>{item.title}</strong> ({item.status})
                <p style={{ margin: "0.2rem 0 0", fontSize: "0.84rem", opacity: 0.8 }}>
                  {item.sellerEmail} · {item.category} · {item.priceCredits} {copy.creditsUnit}
                </p>
              </div>
              <div style={{ display: "flex", gap: "0.4rem" }}>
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
    </section>
  );
}
