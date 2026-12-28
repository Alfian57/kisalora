"use client";

import { useLocale } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import type { StoryScriptSupervisorBoard } from "@/modules/story/script-supervisor";
import css from "../../production.module.css";

export function ScriptSupervisorBoard({ storyId }: { storyId: string }) {
  const isId = useLocale() === "id";
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [board, setBoard] = useState<StoryScriptSupervisorBoard | null>(null);
  const [error, setError] = useState("");

  async function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && !board) {
      await refreshBoard();
    }
  }

  async function refreshBoard() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(storyId)}/script-supervisor`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setError(isId ? "Gagal memuat Script Supervisor Board." : "Could not load Script Supervisor Board.");
        return;
      }
      const json = (await res.json()) as { data?: StoryScriptSupervisorBoard };
      if (json.data) setBoard(json.data);
    } catch {
      setError(isId ? "Kesalahan jaringan saat memuat data." : "Network error while loading board.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      style={{
        borderRadius: 10,
        border: "1px solid rgba(223, 190, 120, 0.25)",
        background: "rgba(22, 25, 28, 0.85)",
        padding: "10px 12px",
        display: "grid",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className={css.tab} onClick={() => void toggleOpen()}>
          <Icon name="layers" size={14} />
          {open
            ? (isId ? "Tutup Script Supervisor Board" : "Hide Script Supervisor Board")
            : (isId ? "Buka Visual Script Supervisor Board" : "Open Visual Script Supervisor Board")}
        </button>
        {open && (
          <button type="button" className={css.btn} disabled={loading} onClick={() => void refreshBoard()}>
            {loading ? (isId ? "Memuat..." : "Refreshing...") : (isId ? "Segarkan" : "Refresh")}
          </button>
        )}
      </div>

      {open && error && <p role="alert" style={{ margin: 0, color: "#e06c75", fontSize: 12.5 }}>{error}</p>}

      {open && board && (
        <div style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, alignItems: "center" }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                color: board.masterStyleAssetId ? "#8EC4A0" : "#DFBE78",
              }}
            >
              <Icon name={board.masterStyleAssetId ? "check" : "warning"} size={13} />
              {board.masterStyleAssetId
                ? (isId ? "Master Style Anchor Aktif" : "Master Style Anchor Active")
                : (isId ? "Master Style Anchor Belum Diset" : "Master Style Anchor Unset")}
            </span>
            <span style={{ color: "var(--studio-muted)" }}>
              {board.headlessSheetDefault
                ? (isId ? "Mode Default: 3-Panel Headless" : "Default Sheet: 3-Panel Headless")
                : (isId ? "Mode Default: Classic Turnaround" : "Default Sheet: Classic Turnaround")}
            </span>
          </div>

          {board.ruleOfTwoProps.filter((p) => p.needsPropSheet).length > 0 && (
            <div
              role="status"
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid rgba(223, 190, 120, 0.45)",
                background: "rgba(223, 190, 120, 0.08)",
                fontSize: 12,
                display: "grid",
                gap: 4,
              }}
            >
              <strong style={{ color: "#DFBE78" }}>
                {isId
                  ? `Audit Rule of 2+ Properti (${board.ruleOfTwoProps.filter((p) => p.needsPropSheet).length} perlu Prop Sheet):`
                  : `Rule of 2+ Prop Audit (${board.ruleOfTwoProps.filter((p) => p.needsPropSheet).length} need Prop Sheet):`}
              </strong>
              {board.ruleOfTwoProps.filter((p) => p.needsPropSheet).map((prop) => (
                <div key={prop.propVersionId}>
                  {`${prop.title} — ${prop.appearanceCount}x (${isId ? "belum punya prop sheet" : "missing approved prop sheet"})`}
                </div>
              ))}
            </div>
          )}

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(241, 239, 231, 0.15)", color: "#DFBE78" }}>
                  <th style={{ padding: "6px 8px" }}>{isId ? "Adegan" : "Scene"}</th>
                  <th style={{ padding: "6px 8px" }}>{isId ? "Lokasi & 3 Aturan" : "Location & Golden 3"}</th>
                  <th style={{ padding: "6px 8px" }}>{isId ? "Cast & State" : "Cast & States"}</th>
                  <th style={{ padding: "6px 8px" }}>{isId ? "Shot" : "Shots"}</th>
                  <th style={{ padding: "6px 8px" }}>{isId ? "Catatan Kontinuitas" : "Continuity Notes"}</th>
                </tr>
              </thead>
              <tbody>
                {board.scenes.map((row) => (
                  <tr key={row.sceneId} style={{ borderBottom: "1px solid rgba(241, 239, 231, 0.08)" }}>
                    <td style={{ padding: "6px 8px", fontWeight: 600 }}>
                      {`${String(row.position + 1).padStart(2, "0")} · ${row.title}`}
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      {row.location ? (
                        <div>
                          <div>{`${row.location.name} (${row.location.environmentState})`}</div>
                          <small style={{ display: "inline-flex", alignItems: "center", gap: 4, color: row.location.goldenRulesReady ? "#8EC4A0" : "#DFBE78" }}>
                            <Icon name={row.location.goldenRulesReady ? "check" : "warning"} size={12} />
                            {row.location.goldenRulesReady
                              ? (isId ? "3 Aturan Siap" : "Golden 3 Ready")
                              : (isId ? "Lengkapi Jangkar/Cahaya" : "Complete Anchor/Light")}
                          </small>
                        </div>
                      ) : (
                        <small style={{ opacity: 0.7 }}>{isId ? "Belum ditautkan" : "Unlinked"}</small>
                      )}
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      {row.characters.length > 0 ? (
                        row.characters.map((ch) => (
                          <div key={ch.versionId}>
                            {`${ch.name} (${ch.versionLabel})${ch.activeCondition ? ` · ${ch.activeCondition}` : ""}${ch.hasVideoId ? " · VideoID" : ""}`}
                          </div>
                        ))
                      ) : (
                        <small style={{ opacity: 0.7 }}>{isId ? "—" : "—"}</small>
                      )}
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      {`${row.shotsSummary.approved}/${row.shotsSummary.total}${row.shotsSummary.contactShotLeads > 0 ? ` · ${row.shotsSummary.contactShotLeads}x 2sLead` : ""}`}
                    </td>
                    <td style={{ padding: "6px 8px", color: row.warnings.length ? "#DFBE78" : "#8EC4A0" }}>
                      {row.warnings.length > 0
                        ? row.warnings.join(" | ")
                        : (isId ? "Bersih" : "Clean")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
