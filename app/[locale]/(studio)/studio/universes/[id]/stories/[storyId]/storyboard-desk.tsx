"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { Tooltip } from "@/app/studio-tooltip";
import type messages from "@/messages/en.json";
import type { EntityHistoryEntry, StoryHistorySnapshot } from "@/modules/history/entity-history";
import type { SceneTransitionDiagnosis } from "@/modules/story/continuity-bridge";
import type { ConnectedEntityLink } from "@/modules/universe/connections";
import { Still, type Option } from "../../creative-ui";
import { SceneContextStrip } from "../../entity-connections-panel";
import { EntityHistoryPanel } from "../../entity-history-panel";
import { HistoryPreviewBanner, StudioEmptyState } from "../../studio-cards";
import { ResizableColumns } from "../../resizable-panels";
import { ContinuityAuditDialog } from "./continuity-audit-dialog";
import { GrayboxPrevisStudio } from "./graybox-previs-studio";
import { SceneAnimaticPlayer } from "./scene-animatic-player";
import { SceneBridgeCard } from "./scene-bridge-card";
import { ScriptSupervisorBoard } from "./script-supervisor-board";
import { AddScene, ShotForm, type Board, type Scene, type Shot, type ShotOptions } from "./shot-form";
import { Script } from "./script";
import { SketchToShotsDialog } from "./sketch-to-shots-dialog";
import { SpatialMapDrawer } from "./spatial-map-drawer";
import { OrderControls } from "./story-actions";
import { InlineSceneCard, InlineShotCard, InlineStoryCard } from "./storyboard-inline-editors";
import css from "../../production.module.css";
import cardCss from "../../studio-cards.module.css";

type EditorCopy = typeof messages.storyEditor;

export function StoryboardDesk({
  board,
  path,
  href,
  storiesListHref,
  editable,
  script,
  voice,
  selectedSceneId,
  selectedShotId,
  locations,
  options,
  castNames,
  sceneContext,
  bridgeDiagnosis,
  editorCopy,
  toolbarSlot,
  shotStageSlot,
  animaticCanGenerate = false,
  dialogueBatchAllowed,
  sketchToShotsAllowed = true,
  providerMode = "mock",
}: {
  board: Board;
  path: string;
  href: string;
  storiesListHref: string;
  editable: boolean;
  script: boolean;
  voice: boolean;
  selectedSceneId?: string;
  selectedShotId?: string;
  locations: Option[];
  options: ShotOptions;
  castNames: Array<{ id: string; versionId: string; name: string }>;
  sceneContext?: {
    location: ConnectedEntityLink | null;
    cast: ConnectedEntityLink[];
    props: ConnectedEntityLink[];
    worldRecords: ConnectedEntityLink[];
    aiHandoffHref?: string;
    sequencerHref?: string;
    timelineClipCount?: number;
  };
  bridgeDiagnosis?: SceneTransitionDiagnosis | null;
  editorCopy: EditorCopy;
  toolbarSlot: ReactNode;
  shotStageSlot: ReactNode;
  animaticCanGenerate?: boolean;
  dialogueBatchAllowed?: boolean;
  sketchToShotsAllowed?: boolean;
  providerMode?: "mock" | "live";
}) {
  const router = useRouter();
  const isId = useLocale() === "id";
  const t = useTranslations("production");
  const c = useTranslations("creative");

  const [createSceneOpen, setCreateSceneOpen] = useState(false);
  const [createShotOpen, setCreateShotOpen] = useState(false);
  const [spatialMapOpen, setSpatialMapOpen] = useState(false);
  const [previsOpen, setPrevisOpen] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [directorToolsOpen, setDirectorToolsOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<EntityHistoryEntry<StoryHistorySnapshot>[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<EntityHistoryEntry<StoryHistorySnapshot> | null>(null);

  const { scenes, ...story } = board;
  const scene: Scene | undefined = scenes.find((row) => row.id === selectedSceneId) ?? scenes[0];
  const shot: Shot | undefined = scene?.shots.find((row) => row.id === selectedShotId) ?? scene?.shots[0];

  const selected = (sceneId: string, shotId?: string, mode?: string) =>
    `${href}?scene=${sceneId}${shotId ? `&shot=${shotId}` : ""}${mode ? `&mode=${mode}` : ""}`;

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(story.id)}/history`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: EntityHistoryEntry<StoryHistorySnapshot>[] };
        setHistoryEntries(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setHistoryLoading(false);
    }
  }, [story.id]);

  const revKey = `${story.revision}:${scenes.map((s) => `${s.id}-${s.revision}-${s.shots.map((sh) => sh.revision).join(",")}`).join("|")}`;

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadHistory(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory, revKey]);

  const previewSnap = previewEntry?.snapshot ?? null;

  return (
    <section className={css.workspace}>
      {toolbarSlot}

      <ResizableColumns
        storageKey="storyboard"
        left={{
          tourId: "storyboard-list",
          title: `${t("scenes")} (${scenes.length})`,
          icon: "layers",
          defaultWidth: 260,
          minWidth: 190,
          maxWidth: 420,
          content: (
            <div className={css.stack}>
              <div className={css.row}>
                <h2 className={css.eyebrow}>{t("scenes")}</h2>
                {editable && (
                  <Tooltip content={c("createScene")} side="bottom">
                    <button
                      type="button"
                      className={`${css.tab} ${css.end}`}
                      aria-label={c("createScene")}
                      onClick={() => setCreateSceneOpen(true)}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                  </Tooltip>
                )}
              </div>

              <div className={css.rail}>
                {scenes.length === 0 && (
                  <StudioHubEmpty embedded headingLevel={3} icon="layers" title={t("scenes")} description={t("noScenes")} />
                )}
                {scenes.map((row, i) => (
                  <Link
                    key={row.id}
                    prefetch={false}
                    className={css.item}
                    href={selected(row.id, undefined, script ? "script" : voice ? "dialogue" : "storyboard")}
                    aria-current={scene?.id === row.id || undefined}
                  >
                    <span className={css.mono}>{String(i + 1).padStart(2, "0")}</span>
                    <span className={css.ellipsis}>
                      <strong className={css.ellipsis}>{row.title}</strong>
                      <small>
                        {row.shots.length} {t("shots")} · {row.shots.reduce((sum, item) => sum + item.durationMs, 0) / 1000} s
                      </small>
                    </span>
                  </Link>
                ))}
              </div>

              {editable && (
                <OrderControls
                  items={scenes.map(({ id, title }) => ({ id, title }))}
                  revision={story.revision}
                  path={`/api/v1/stories/${story.id}/reorder`}
                  copy={editorCopy}
                />
              )}

              {scene && (
                <div className={`${css.separate} ${css.tight}`}>
                  <div className={css.row}>
                    <h2 className={css.eyebrow}>{t("shotList")}</h2>
                    {editable && (
                      <Tooltip content={c("createShot")} side="bottom">
                        <button
                          type="button"
                          className={`${css.tab} ${css.end}`}
                          aria-label={c("createShot")}
                          onClick={() => setCreateShotOpen(true)}
                        >
                          <Icon name="plus" size={14} />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                  <div className={css.rail}>
                    {scene.shots.length === 0 && (
                      <StudioHubEmpty embedded headingLevel={3} icon="film" title={t("shotList")} description={t("noShots")} />
                    )}
                    {scene.shots.map((row) => (
                      <Link
                        key={row.id}
                        className={css.item}
                        aria-current={row.id === shot?.id || undefined}
                        href={selected(scene.id, row.id, voice ? "dialogue" : "storyboard")}
                        prefetch={false}
                      >
                        <span className={css.thumb}>
                          <Still id={row.production.pictureId ?? row.production.previewPictureId} alt="" icon="film" size={18} />
                        </span>
                        <span className={css.ellipsis}>
                          <strong className={css.ellipsis}>{row.title}</strong>
                          <small>{row.durationMs / 1000} s · {t(row.production.status ?? "draft")}</small>
                        </span>
                      </Link>
                    ))}
                  </div>
                  {editable && (
                    <OrderControls
                      items={scene.shots.map(({ id, title }) => ({ id, title }))}
                      revision={scene.revision}
                      path={`/api/v1/scenes/${scene.id}/reorder`}
                      copy={editorCopy}
                    />
                  )}
                </div>
              )}
            </div>
          ),
        }}
        center={
          <div className={css.stage} data-tour="storyboard-stage">
            {previewSnap && previewEntry ? (
              <div className={css.stack}>
                <HistoryPreviewBanner
                  versionNumber={previewEntry.versionNumber}
                  subtitle={t("historyPreviewReadOnly")}
                  editable={editable}
                  onExit={() => setPreviewEntry(null)}
                />

                <section className={cardCss.card}>
                  <div className={cardCss.cardTitle}>
                    <span className={cardCss.cardTitleLabel}>
                      <Icon name="book" size={14} />
                      {editorCopy.storyDetails}
                    </span>
                  </div>
                  <h2 className={css.title}>{previewSnap.title}</h2>
                  {previewSnap.synopsis && <p className={cardCss.prose}>{previewSnap.synopsis}</p>}
                  {previewSnap.narrative && (
                    <div className={cardCss.proseSurface}>
                      <small>{t("script")}</small>
                      <p className={cardCss.prose}>{previewSnap.narrative}</p>
                    </div>
                  )}
                </section>

                {previewSnap.scenes.map((sc, sIdx) => (
                  <section key={sc.id} className={cardCss.card}>
                    <div className={cardCss.cardTitle}>
                      <span className={cardCss.cardTitleLabel}>
                        <Icon name="layers" size={14} />
                        {String(sIdx + 1).padStart(2, "0")} · {sc.title}
                      </span>
                    </div>
                    {sc.summary && <p className={cardCss.prose}>{sc.summary}</p>}
                    <div className={cardCss.traitGrid}>
                      {sc.shots.map((sh, shIdx) => (
                        <div key={sh.id} className={cardCss.traitBox}>
                          <small>{shIdx + 1} · {sh.title} ({sh.durationMs / 1000} s)</small>
                          <p>{sh.action}</p>
                          {sh.dialogue.length > 0 && (
                            <p style={{ color: "var(--studio-muted)", marginTop: 4 }}>
                              {sh.dialogue.map((d) => `${d.speaker}: "${d.text}"`).join(" / ")}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : script ? (
              <div className={css.sheet}>
                <InlineStoryCard
                  story={story}
                  editable={editable}
                  copy={editorCopy}
                  deleteDest={storiesListHref}
                  onChanged={() => {
                    void loadHistory();
                    router.refresh();
                  }}
                />
                {editable ? <Script key={`${story.id}-${story.revision}`} story={story} />
                  : story.narrative ? <p className={css.text}>{story.narrative}</p>
                    : <StudioHubEmpty embedded headingLevel={3} icon="book" title={t("script")} description={editorCopy.storyDetails} />}
                {scenes.map((row, i) => (
                  <section key={row.id} className={cardCss.card}>
                    <Link className={css.accent} href={selected(row.id, undefined, "storyboard")}>
                      {i + 1} · {row.title}
                      {locations.find((item) => item.value === row.locationVersionId)?.label
                        ? ` · ${locations.find((item) => item.value === row.locationVersionId)?.label}`
                        : ""}
                    </Link>
                    {row.summary && <p className={cardCss.prose}>{row.summary}</p>}
                    {row.shots.map((item) => (
                      <div key={item.id} className={cardCss.traitBox}>
                        <Link href={selected(row.id, item.id, "storyboard")}>
                          <strong>{item.title}</strong> · {item.action}
                        </Link>
                        {item.dialogue.map((line) => (
                          <p key={line.id} style={{ color: "var(--studio-muted)" }}>
                            <strong>{line.speaker}:</strong> {line.text}
                          </p>
                        ))}
                      </div>
                    ))}
                  </section>
                ))}
              </div>
            ) : (
              <div className={css.stack}>
                <ScriptSupervisorBoard storyId={story.id} />
                <div className={css.row}>
                  <button
                    type="button"
                    className={css.tab}
                    aria-expanded={directorToolsOpen}
                    onClick={() => setDirectorToolsOpen((prev) => !prev)}
                  >
                    <Icon name={directorToolsOpen ? "chevronUp" : "sliders"} size={14} />
                    {isId ? "Alat Sutradara & Previs" : "Director & Previs Tools"}
                  </button>
                  {directorToolsOpen && (
                    <>
                      <button type="button" className={css.tab} onClick={() => setAuditOpen(true)}>
                        <Icon name="check" size={14} />
                        {isId ? "Audit Kontinuitas" : "Continuity Audit"}
                      </button>
                      {editable && (
                        <>
                          <button type="button" className={css.tab} onClick={() => setSpatialMapOpen(true)}>
                            <Icon name="mapPin" size={14} />
                            {isId ? "Denah Spasial 2D" : "2D Spatial Map"}
                          </button>
                          <button type="button" className={css.tab} onClick={() => setPrevisOpen(true)}>
                            <Icon name="film" size={14} />
                            {isId ? "Previs 3D Gray-Box" : "3D Gray-Box Previs"}
                          </button>
                          {sketchToShotsAllowed && (
                            <button type="button" className={css.tab} onClick={() => setSketchOpen(true)}>
                              <Icon name="sparkles" size={14} />
                              {isId ? "Sketsa ke Shot" : "Sketch to Shots"}
                            </button>
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
                {scene && sceneContext && <SceneContextStrip {...sceneContext} />}
                {scene && bridgeDiagnosis && (
                  <SceneBridgeCard
                    key={`${bridgeDiagnosis.fromSceneId}-${bridgeDiagnosis.toSceneId}-${scene.revision}`}
                    diagnosis={bridgeDiagnosis}
                    editable={editable}
                    onChanged={() => {
                      void loadHistory();
                      router.refresh();
                    }}
                  />
                )}
                {scene && (
                  <InlineSceneCard
                    key={`${scene.id}-${scene.revision}`}
                    scene={scene}
                    locations={locations}
                    editable={editable}
                    copy={editorCopy}
                    onChanged={() => {
                      void loadHistory();
                      router.refresh();
                    }}
                  />
                )}

                {scene && scene.shots.length > 0 && (
                  <SceneAnimaticPlayer
                    key={`animatic-${scene.id}-${scene.revision}`}
                    scene={scene}
                    editable={editable}
                    canGenerate={animaticCanGenerate}
                    dialogueBatchAllowed={dialogueBatchAllowed ?? animaticCanGenerate}
                    provider={providerMode}
                    sequencerHref={sceneContext?.sequencerHref}
                    selectedShotId={shot?.id}
                    onChanged={() => {
                      void loadHistory();
                      router.refresh();
                    }}
                  />
                )}

                {shot && scene && (
                  <div className={css.slider}>
                    {scene.shots.map((item, i) => (
                      <Link
                        key={item.id}
                        href={selected(scene.id, item.id, voice ? "dialogue" : "storyboard")}
                        prefetch={false}
                        className={css.tile}
                        aria-current={item.id === shot.id || undefined}
                      >
                        <span className={css.frame}>
                          <Still id={item.production.pictureId ?? item.production.previewPictureId} alt="" icon="film" />
                        </span>
                        <span className={css.ellipsis}>{i + 1} · {item.title} · {item.durationMs / 1000} s</span>
                      </Link>
                    ))}
                  </div>
                )}

                {shot && scene ? (
                  <>
                    <InlineShotCard
                      key={`${shot.id}-${shot.revision}`}
                      sceneId={scene.id}
                      shot={shot}
                      options={options}
                      castNames={castNames}
                      path={path}
                      editable={editable}
                      copy={editorCopy}
                      onChanged={() => {
                        void loadHistory();
                        router.refresh();
                      }}
                    />
                    {shotStageSlot}
                  </>
                ) : (
                  <StudioEmptyState
                    icon="storyboard"
                    title={scene ? t("shotList") : t("scenes")}
                    body={scene ? t("noShots") : t("noScenes")}
                    stage
                    actions={editable ? (
                      <button
                        type="button"
                        className={css.primary}
                        onClick={() => (scene ? setCreateShotOpen(true) : setCreateSceneOpen(true))}
                      >
                        <Icon name="plus" size={14} />
                        {scene ? c("createShot") : c("createScene")}
                      </button>
                    ) : undefined}
                  />
                )}
              </div>
            )}
          </div>
        }
        right={{
          tourId: "storyboard-history",
          title: t("historyPanel"),
          icon: "history",
          defaultWidth: 336,
          minWidth: 250,
          maxWidth: 480,
          content: (
            <div>
              <EntityHistoryPanel
                entries={historyEntries}
                loading={historyLoading}
                editable={editable}
                previewId={previewEntry?.id ?? null}
                restorePath={(historyId) => `/api/v1/stories/${encodeURIComponent(story.id)}/history/${encodeURIComponent(historyId)}/restore`}
                onSelectPreview={(entry) => setPreviewEntry(entry)}
                onRestored={async () => {
                  await loadHistory();
                  router.refresh();
                }}
              />
            </div>
          ),
        }}
      />

      <StudioActionDialog
        open={createSceneOpen}
        wide
        title={c("createScene")}
        onClose={() => setCreateSceneOpen(false)}
      >
        {createSceneOpen && (
          <AddScene
            storyId={story.id}
            href={href}
            locations={locations}
            onCancel={() => setCreateSceneOpen(false)}
          />
        )}
      </StudioActionDialog>

      <StudioActionDialog
        open={createShotOpen}
        size="xl"
        title={c("createShot")}
        onClose={() => setCreateShotOpen(false)}
      >
        {scene && createShotOpen && (
          <ShotForm
            key={`new-shot-dialog-${scene.id}`}
            href={href}
            sceneId={scene.id}
            options={options}
            onCancel={() => setCreateShotOpen(false)}
          />
        )}
      </StudioActionDialog>

      <SpatialMapDrawer
        open={spatialMapOpen}
        universeId={story.universeId}
        shotId={shot?.id}
        onClose={() => setSpatialMapOpen(false)}
      />

      <GrayboxPrevisStudio
        open={previsOpen}
        universeId={story.universeId}
        shotId={shot?.id}
        onClose={() => setPrevisOpen(false)}
      />

      <SketchToShotsDialog
        open={sketchOpen}
        storyId={story.id}
        sceneId={scene?.id}
        onClose={() => setSketchOpen(false)}
      />

      <ContinuityAuditDialog
        open={auditOpen}
        storyId={story.id}
        onClose={() => setAuditOpen(false)}
      />
    </section>
  );
}
