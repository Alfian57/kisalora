"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";

type PassCopy = typeof messages.projectPass;

export function ProjectPassPanel({
  copy,
  locale,
  universes,
  activePasses,
}: {
  copy: PassCopy;
  locale: "en" | "id";
  universes: Array<{ id: string; name: string }>;
  activePasses: Array<{ id: string; universeId: string; universeName: string; expiresAt: string }>;
}) {
  const router = useRouter();
  const [universeId, setUniverseId] = useState(universes[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeByUniverse = new Map(activePasses.map((pass) => [pass.universeId, pass]));
  const available = universes.filter((universe) => !activeByUniverse.has(universe.id));
  const chosen = available.some((universe) => universe.id === universeId) ? universeId : available[0]?.id ?? "";
  async function handleBuy() {
    if (!chosen || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/billing/project-pass", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `pass-${chosen}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ universeId: chosen, locale }),
      });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      const body = (await response.json()) as { data?: { checkoutUrl?: string | null } };
      if (body.data?.checkoutUrl) {
        window.location.href = body.data.checkoutUrl;
        return;
      }
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} style={{ display: "grid", gap: "0.75rem" }} aria-labelledby="project-pass-heading">
      <h2 id="project-pass-heading" style={{ margin: 0, fontSize: "1.05rem" }}>{copy.title}</h2>
      <p style={{ margin: 0, opacity: 0.82, fontSize: "0.88rem" }}>{copy.subtitle}</p>

      {activePasses.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.88rem" }}>
          {activePasses.map((pass) => (
            <li key={pass.id}>
              <strong>{pass.universeName}</strong> · {copy.activeBadge} ({copy.expiresLabel}{" "}
              {new Date(pass.expiresAt).toISOString().slice(0, 10)})
            </li>
          ))}
        </ul>
      )}

      {universes.length > 0 ? (
        <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
            <span>{copy.universeLabel}</span>
            <select className={styles.input} value={chosen} onChange={(e) => setUniverseId(e.target.value)}>
              {universes.map((u) => (
                <option key={u.id} value={u.id} disabled={activeByUniverse.has(u.id)}>{u.name}{activeByUniverse.has(u.id) ? ` · ${copy.activeBadge}` : ""}</option>
              ))}
            </select>
          </label>
          <button type="button" className={styles.primary} disabled={busy || !chosen} onClick={() => void handleBuy()}>
            {copy.buyButton}
          </button>
        </div>
      ) : (
        <p style={{ margin: 0, opacity: 0.72, fontSize: "0.86rem" }}>{copy.noUniverses}</p>
      )}
      {error ? <p role="alert" style={{ margin: 0, color: "#e06c75", fontSize: "0.85rem" }}>{error}</p> : null}
    </section>
  );
}
