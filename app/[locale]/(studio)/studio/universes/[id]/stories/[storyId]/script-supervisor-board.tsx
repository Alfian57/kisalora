"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { TableRowsSkeleton } from "@/app/studio-skeletons";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import type { StoryScriptSupervisorBoard } from "@/modules/story/script-supervisor";
import css from "../../production.module.css";
import styles from "./script-supervisor-board.module.css";

export function ScriptSupervisorBoard({ storyId }: { storyId: string }) {
  const isId = useLocale() === "id";
  const t = useTranslations("production");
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

  const missingPropSheets = board ? board.ruleOfTwoProps.filter((p) => p.needsPropSheet) : [];

  return (
    <section className={styles.card}>
      <div className={styles.header}>
        <button type="button" className={css.tab} aria-pressed={open} onClick={() => void toggleOpen()}>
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

      {open && error && <p role="alert" className={styles.error}>{error}</p>}

      {open && loading && !board && (
        <TableRowsSkeleton label={isId ? "Memuat Script Supervisor Board…" : "Loading Script Supervisor Board…"} cols={4} rows={4} />
      )}

      {open && board && (
        <div className={styles.body}>
          <div className={styles.metaRow}>
            <span className={board.masterStyleAssetId ? styles.statusOk : styles.statusWarn}>
              <Icon name={board.masterStyleAssetId ? "check" : "warning"} size={13} />
              {board.masterStyleAssetId
                ? (isId ? "Master Style Anchor Aktif" : "Master Style Anchor Active")
                : (isId ? "Master Style Anchor Belum Diset" : "Master Style Anchor Unset")}
            </span>
            <span className={styles.muted}>
              {board.headlessSheetDefault
                ? (isId ? "Mode Default: 3-Panel Headless" : "Default Sheet: 3-Panel Headless")
                : (isId ? "Mode Default: Classic Turnaround" : "Default Sheet: Classic Turnaround")}
            </span>
          </div>

          {missingPropSheets.length > 0 && (
            <div role="status" className={styles.auditBox}>
              <strong>
                {isId
                  ? `Audit Rule of 2+ Properti (${missingPropSheets.length} perlu Prop Sheet):`
                  : `Rule of 2+ Prop Audit (${missingPropSheets.length} need Prop Sheet):`}
              </strong>
              {missingPropSheets.map((prop) => (
                <div key={prop.propVersionId}>
                  {`${prop.title} — ${prop.appearanceCount}x (${isId ? "belum punya prop sheet" : "missing approved prop sheet"})`}
                </div>
              ))}
            </div>
          )}

          {board.scenes.length === 0 ? (
            <StudioHubEmpty
              embedded
              headingLevel={3}
              icon="storyboard"
              title={t("scenes")}
              description={t("noScenes")}
            />
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{isId ? "Adegan" : "Scene"}</th>
                    <th>{isId ? "Lokasi & 3 Aturan" : "Location & Golden 3"}</th>
                    <th>{isId ? "Cast & State" : "Cast & States"}</th>
                    <th>{isId ? "Shot" : "Shots"}</th>
                    <th>{isId ? "Catatan Kontinuitas" : "Continuity Notes"}</th>
                  </tr>
                </thead>
                <tbody>
                  {board.scenes.map((row) => (
                    <tr key={row.sceneId}>
                      <td className={styles.sceneCell}>
                        {`${String(row.position + 1).padStart(2, "0")} · ${row.title}`}
                      </td>
                      <td>
                        {row.location ? (
                          <div>
                            <div>{`${row.location.name} (${row.location.environmentState})`}</div>
                            <small className={row.location.goldenRulesReady ? styles.statusOk : styles.statusWarn}>
                              <Icon name={row.location.goldenRulesReady ? "check" : "warning"} size={12} />
                              {row.location.goldenRulesReady
                                ? (isId ? "3 Aturan Siap" : "Golden 3 Ready")
                                : (isId ? "Lengkapi Jangkar/Cahaya" : "Complete Anchor/Light")}
                            </small>
                          </div>
                        ) : (
                          <small className={styles.muted}>{isId ? "Belum ditautkan" : "Unlinked"}</small>
                        )}
                      </td>
                      <td>
                        {row.characters.length > 0 ? (
                          row.characters.map((ch) => (
                            <div key={ch.versionId}>
                              {`${ch.name} (${ch.versionLabel})${ch.activeCondition ? ` · ${ch.activeCondition}` : ""}${ch.hasVideoId ? " · VideoID" : ""}`}
                            </div>
                          ))
                        ) : (
                          <small className={styles.muted}>—</small>
                        )}
                      </td>
                      <td>
                        {`${row.shotsSummary.approved}/${row.shotsSummary.total}${row.shotsSummary.contactShotLeads > 0 ? ` · ${row.shotsSummary.contactShotLeads}x 2sLead` : ""}`}
                      </td>
                      <td className={row.warnings.length ? styles.noteWarn : styles.noteOk}>
                        {row.warnings.length > 0
                          ? row.warnings.join(" | ")
                          : (isId ? "Bersih" : "Clean")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
