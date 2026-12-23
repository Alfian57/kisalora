import Link from "next/link";
import { notFound } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { getDatabase } from "@/db/client";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { ApiError } from "@/lib/http";
import { mediaIndex } from "@/modules/asset/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { listReferences } from "@/modules/story/references";
import { listStories, readStoryboard } from "@/modules/story/service";
import { studioPath } from "@/modules/universe/preferences";
import { universeId } from "@/modules/universe/schemas";
import { listWorldRecords } from "@/modules/world/service";
import { RenderExport } from "../../assets/render-export";
import { Still } from "../../creative-ui";
import { ownedUniverse } from "../../owned-universe";
import { AddScene, ShotForm, StoryForm } from "./shot-form";
import { OrderControls, RemoveItem, SceneEditor } from "./story-actions";
import { Script } from "./script";
import { ShotStage } from "./shot-stage";
import { StoryEpisodeSwitcher } from "./story-episode-switcher";
import { SceneGeneratorTrigger } from "../scene-generator-trigger";
import { ResizableColumns } from "../../resizable-panels";
import css from "../../production.module.css";

export const instant = false;

export default async function StoryboardPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/stories/[storyId]">) {
  const [{ locale, id, storyId }, search, copy, t] = await Promise.all([params, searchParams, getMessages(), getTranslations("production")]);
  if (!universeId.safeParse(storyId).success) notFound();
  const { creative: c, storyEditor: editor } = copy;
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const editable = role !== "reviewer" && !universe.archivedAt;
  const owner = editable && role === "owner";
  const [board, allStories, refs, plan, assets, world] = await Promise.all([
    readStoryboard(ownerId, storyId).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) notFound();
      throw error;
    }),
    listStories(ownerId, id),
    listReferences(ownerId, id), getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)),
    mediaIndex(ownerId, id), listWorldRecords(ownerId, id),
  ]);
  if (board.universeId !== id) notFound();
  const { scenes, ...story } = board;
  const { limits } = plan;
  const script = search.mode === "script";
  const voice = search.mode === "dialogue";
  const scene = scenes.find((row) => row.id === search.scene)
    ?? scenes.find((row) => row.shots.some((item) => item.id === search.shot)) ?? scenes[0];
  const shot = scene?.shots.find((row) => row.id === search.shot) ?? scene?.shots[0];
  const href = studioPath(path, "storyboard", storyId);
  const selected = (sceneId: string, shotId?: string, mode?: string) =>
    href+"?scene="+sceneId+(shotId ? "&shot="+shotId : "")+(mode ? "&mode="+mode : "");
  const tabLink = (mode: string) => scene ? selected(scene.id, shot?.id, mode) : href+(mode ? "?mode="+mode : "");
  const active = assets.filter((row) => !row.archivedAt);
  const media = (kind: "image" | "video") => active.filter((row) => row.assetType === kind && row.approvedAt)
    .map((row) => ({ value: row.id, label: row.title || row.originalName || row.id }));
  const locations = refs.locations.filter((row) => row.approvedAt).map((row) => ({ value: row.versionId, label: row.name+" · v"+row.version }));
  const images = media("image");
  const options = {
    images, clips: media("video"),
    cast: refs.characters.filter((row) => row.approvedAt).map((row) => ({ value: row.versionId, label: row.name+" · v"+row.version })),
    people: Array.from(new Map(refs.characters.map((row) => [row.id, row.name])), ([value, label]) => ({ value, label })),
    props: world.filter((row) => row.kind === "prop" && !row.archivedAt).flatMap((row) =>
      row.versions.filter((v) => v.approvedAt).map((v) => ({ value: v.id, label: v.title+" · v"+v.version }))),
  };
  const referenceId = shot?.production.pictureId ?? refs.characters.find((row) => row.versionId === shot?.characterVersionId)?.imageId
    ?? refs.locations.find((row) => row.versionId === scene?.locationVersionId)?.imageId;
  const generation = owner && limits.individualShotRegeneration && generationAvailable() && shot ? {
    provider: getGenerationProviderMode() === "fal" ? "fal" as const : "mock" as const,
    premiumAvailable: limits.premiumGeneration, universeId: id, shotId: shot.id, jobsPath: `/${locale}/studio/jobs`,
    initialReference: images.find((row) => row.value === referenceId)?.value, initialPrompt: shot.action,
    images: images.map(({ value, label }) => ({ id: value, title: label })), copy: copy.generation,
  } : undefined;
  const makeScene = <AddScene storyId={storyId} href={href} locations={locations} />;
  const makeShot = scene && <ShotForm key={`new-shot-${scene.id}`} href={href} sceneId={scene.id} options={options} />;
  return <section className={css.workspace}>
    <header className={css.tools}>
      <Link className={css.tab} href={studioPath(path, "stories")} aria-label={c.stories}><Icon name="chevronLeft" /></Link>
      <h1 className={css.srOnly}>{story.title}</h1>
      <StoryEpisodeSwitcher
        path={path}
        currentId={story.id}
        episodes={allStories.map(({ id: epId, title, season, episode }) => ({ id: epId, title, season, episode }))}
        mode={script ? "script" : voice ? "dialogue" : "storyboard"}
        editable={editable}
      />
      <div className={css.tabs}>
        <Link className={css.tab} href={tabLink("script")} aria-current={script || undefined}><Icon name="book" size={16} />{t("script")}</Link>
        <Link className={css.tab} href={tabLink("")} aria-current={!script && !voice || undefined}><Icon name="storyboard" size={16} />{t("board")}</Link>
        <Link className={css.tab} href={tabLink("dialogue")} aria-current={voice || undefined}><Icon name="mic" size={16} />{t("voice")}</Link>
      </div>
      <span className={css.grow} />
      {editable && (
        <SceneGeneratorTrigger
          path={path}
          planCode={plan.code}
          enabled={limits.aiSceneGenerator}
          editable={editable}
          stories={[{ value: story.id, label: story.title }]}
          locations={locations}
          characters={options.cast}
          initialStoryId={story.id}
        />
      )}
      <Link className={css.primary} href={studioPath(path, "edit", story.id)}><Icon name="scissors" size={15} />{t("sequence")}</Link>
    </header>
    <ResizableColumns
      storageKey="storyboard"
      left={{
        title: `${t("scenes")} (${scenes.length})`,
        icon: "layers",
        defaultWidth: 260,
        minWidth: 190,
        maxWidth: 420,
        content: (
          <div className={css.stack}>
            <div className={css.rail}>{scenes.map((row, i) => <Link key={row.id} prefetch={false} className={css.item}
              href={selected(row.id, undefined, script ? "script" : voice ? "dialogue" : undefined)} aria-current={scene?.id === row.id || undefined}>
              <span className={css.mono}>{String(i+1).padStart(2, "0")}</span>
              <span className={css.ellipsis}><strong className={css.ellipsis}>{row.title}</strong>
                <small>{row.shots.length} {t("shots")} · {row.shots.reduce((sum, row) => sum+row.durationMs, 0)/1000} s</small></span>
            </Link>)}</div>
            {editable && <OrderControls items={scenes.map(({ id, title }) => ({ id, title }))} revision={story.revision} path={`/api/v1/stories/${story.id}/reorder`} copy={editor} />}
            {scene && editable && <details key={"new"+scene.id}><summary>{c.createScene}</summary>{makeScene}</details>}
            {scene && <div className={css.separate+" "+css.tight}>
              <h3>{t("shotList")}</h3>
              <div className={css.rail}>{scene.shots.map((row) => <Link key={row.id} className={css.item} aria-current={row.id === shot?.id || undefined}
                href={selected(scene.id, row.id, voice ? "dialogue" : undefined)} prefetch={false}>
                <span className={css.thumb}><Still id={row.production.pictureId} alt="" icon="film" /></span>
                <span className={css.ellipsis}><strong className={css.ellipsis}>{row.title}</strong>
                  <small>{row.durationMs/1000} s · {t(row.production.status ?? "draft")}</small></span>
              </Link>)}</div>
              {editable && <OrderControls items={scene.shots.map(({ id, title }) => ({ id, title }))} revision={scene.revision} path={`/api/v1/scenes/${scene.id}/reorder`} copy={editor} />}
            </div>}
          </div>
        ),
      }}
      center={
        <div className={css.stage}>
        {script ? <div className={css.sheet}>
          <h2 className={css.title}>{story.title}</h2>
          {editable ? <Script key={story.id} story={story} /> : <p className={css.text}>{story.narrative}</p>}
          {scenes.map((row, i) => <section key={row.id} className={css.stack+" "+css.separate}>
            <Link className={css.accent} href={selected(row.id)}>{i+1} · {row.title} · {locations.find((item) => item.value === row.locationVersionId)?.label}</Link>
            <p className={css.text}>{row.summary}</p>
            {row.shots.map((item) => <div key={item.id} className={css.tight}>
              <Link href={selected(row.id, item.id)}><strong>{item.title}</strong> · {item.action}</Link>
              {item.dialogue.map((line) => <blockquote className={css.panel} key={line.id}><small>{line.speaker}</small><p>{line.text}</p></blockquote>)}
            </div>)}
          </section>)}
        </div> : <div className={css.stack}>
          {scene && <div><h2 className={css.title}>{scene.title}</h2><p className={css.muted}>{scene.summary}</p></div>}
          {shot && <div className={css.slider}>
            {scene.shots.map((item, i) => <Link key={item.id} href={selected(scene.id, item.id, voice ? "dialogue" : undefined)}
              prefetch={false} className={css.tile} aria-current={item.id === shot.id || undefined}>
              <span className={css.frame}><Still id={item.production.pictureId} alt="" icon="film" /><span className={css.badge}>{item.durationMs/1000} s</span></span>
              <span className={css.ellipsis}>{i+1} · {item.title}</span>
            </Link>)}
          </div>}
          {shot ? <ShotStage actorId={ownerId} {...{ path, editable, shot }} story={board} people={refs.characters} media={assets}
            generator={generation} shotAiLocked={owner && generationAvailable() && !limits.individualShotRegeneration} planCode={plan.code} voiceMode={voice} /> : <div className={css.empty}><Icon name="storyboard" size={44} />
              <p>{scene ? t("noShots") : t("noScenes")}</p></div>}
          {owner && <details><summary>{t("quickRender")}</summary>
            <RenderExport assets={active.map((asset) => ({
              id: asset.id, name: asset.title || asset.originalName || c.stories, assetType: asset.assetType, durationMs: asset.durationMs,
            }))} copy={copy.renderExport} universeId={id} enabled={limits.sequencer && limits.renders > 0}
              maxHeight={limits.maxRenderHeight} maxDuration={limits.maxRenderSeconds} />
          </details>}
        </div>}
      </div>
      }
      right={{
        title: t("inspector"),
        icon: "sliders",
        defaultWidth: 360,
        minWidth: 260,
        maxWidth: 540,
        content: (
          <div className={css.stack}>
            {editable && <>
              <details><summary>{editor.storyDetails}</summary>
                <StoryForm key={story.revision} story={story} />
                <RemoveItem name={story.title} path={`/api/v1/stories/${story.id}`} revision={story.revision} copy={editor} destination={studioPath(path, "stories")} />
              </details>
              {scene ? <>
                <details id="scene-editor" key={scene.id}><summary>{editor.sceneDetails}</summary>
                  <SceneEditor key={scene.revision} scene={scene} copy={editor} locations={locations} />
                  <RemoveItem name={scene.title} path={`/api/v1/scenes/${scene.id}`} revision={scene.revision} copy={editor} />
                </details>
                {shot ? <>
                  <details key={"add"+shot.id}><summary>{c.createShot}</summary>{makeShot}</details>
                  <h3 className={css.separate}>{editor.shotDetails}</h3>
                  <div id="shot-inspector"><ShotForm key={shot.id+shot.revision} {...{ href, options, shot }} sceneId={scene.id} /></div>
                  <RemoveItem name={shot.title} path={`/api/v1/shots/${shot.id}`} revision={shot.revision} copy={editor} />
                </> : makeShot}
              </> : makeScene}
            </>}
            {!editable && scene && <><h3>{scene.title}</h3><p>{scene.summary}</p><p>{scene.transition}</p>
              <small>{locations.find((item) => item.value === scene.locationVersionId)?.label}</small></>}
          </div>
        ),
      }}
    />
  </section>;
}
