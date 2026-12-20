import { GenerateImage } from "../../assets/generate-image";
import { DialogueEditor } from "./dialogue-editor";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { OrderControls, RemoveItem, SceneEditor } from "./story-actions";
import { sceneStateFields } from "@/modules/story/schemas";
import { getDatabase } from "@/db/client";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { listAssets } from "@/modules/asset/service";
import { RenderExport } from "../../assets/render-export";
import { notFound } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";
import { ApiError } from "@/lib/http";
import { listReferences } from "@/modules/story/references";
import { readStoryboard } from "@/modules/story/service";
import { universeId } from "@/modules/universe/schemas";
import styles from "@/app/workspace.module.css";
import { CreativeForm } from "../../creative-controls";
import { ownedUniverse } from "../../owned-universe";

export default async function StoryboardPage({
  params,
}: PageProps<"/[locale]/studio/universes/[id]/stories/[storyId]">) {
  const [{ locale, id, storyId }, { creative: copy, storyEditor: editor, renderExport, generation }, t, dialogueCopy] = await Promise.all([params, getMessages(), getTranslations("creative"), getTranslations("dialogue")]);
  if (!universeId.safeParse(storyId).success) notFound();
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const canEdit = role !== "reviewer";
  const isOwner = role === "owner";
  const [story, references, plan, assets] = await Promise.all([
    readStoryboard(ownerId, storyId).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) notFound();
      throw error;
    }),
    listReferences(ownerId, id),
    getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)),
    listAssets(ownerId, id),
  ]);
  if (story.universeId !== universe.id) notFound();
  const asOptions = (rows: { versionId: string; name: string; approvedAt: Date | null }[]) => rows
    .filter((row) => row.approvedAt).map((row) => ({ value: row.versionId, label: row.name }));
  const locations = asOptions(references.locations);
  const approvedImages = assets.filter((asset) => asset.assetType === "image" && asset.approvedAt)
    .map((asset) => ({ id: asset.id, title: asset.originalName ?? copy.character }));
  const generationMode = getGenerationProviderMode() === "fal" ? "fal" : "mock";
  const characters = asOptions(references.characters);
  const storyPath = `/api/v1/stories/${story.id}`;
  const edit = (revision: number) => ({ revision, conflict: editor.conflict });

  return (
    <>
      <a className={styles.breadcrumb} href={`${path}/stories`}>{copy.stories}</a>
      <h1 className={styles.title}>{story.title}</h1>
      {story.synopsis && <p className={styles.intro}>{story.synopsis}</p>}
      {story.narrative && <p className={styles.cardText}>{story.narrative}</p>}
      {canEdit && !universe.archivedAt && <section className={styles.panel}>
        <details>
          <summary>{editor.storyDetails}</summary>
          <CreativeForm copy={copy} label={editor.save} path={storyPath} edit={edit(story.revision)} fields={[
            { kind: "text", name: "title", label: editor.title, max: 120, initial: story.title },
            { kind: "textarea", name: "synopsis", label: editor.synopsis, max: 2000, initial: story.synopsis, optional: true },
            { kind: "textarea", name: "narrative", label: editor.narrative, max: 6000, initial: story.narrative, optional: true },
            { kind: "text", name: "style", label: editor.style, max: 160, initial: story.style, optional: true },
            { kind: "text", name: "language", label: editor.language, max: 35, initial: story.language },
          ]} />
          <RemoveItem name={story.title} revision={story.revision} path={storyPath} copy={editor} destination={`${path}/stories`} />
        </details>
        <OrderControls items={story.scenes} revision={story.revision} path={`${storyPath}/reorder`} copy={editor} />
      </section>}
      <div className={styles.stack}>
        {story.scenes.map((scene, index) => (
          <section className={styles.panel} key={scene.id}>
            <h2 className={styles.cardTitle}>{scene.title}</h2>
            {scene.summary && <p className={styles.cardText}>{scene.summary}</p>}
            <p className={styles.cardText}>
              {locations.find(({ value }) => value === scene.locationVersionId)?.label ?? copy.noLocation}
            </p>
            {!scene.locationVersionId && <p role="status">{editor.missingLocation}</p>}
            {plan.limits.advancedContinuity && index > 0 && sceneStateFields.map((field) => {
              const previous = story.scenes[index - 1].after[field];
              const current = scene.before[field];
              if (!previous || !current || previous.toLowerCase() === current.toLowerCase()) return null;
              return <p key={field} className={styles.cardText}>{editor[field]} · {previous} → {current}
                {scene.transition ? ` · ${scene.transition}` : ` · ${editor.stateMismatch}`}</p>;
            })}
            {canEdit && !universe.archivedAt && <details>
              <summary>{editor.sceneDetails}</summary>
              <SceneEditor scene={scene} copy={editor} locations={locations} />
              <RemoveItem name={scene.title} revision={scene.revision} path={`/api/v1/scenes/${scene.id}`} copy={editor} />
            </details>}
            {canEdit && !universe.archivedAt && <OrderControls items={scene.shots} revision={scene.revision} path={`/api/v1/scenes/${scene.id}/reorder`} copy={editor} />}
            <ol className={styles.grid} role="list">
              {scene.shots.map((shot) => (
                <li className={styles.panel} key={shot.id}>
                  <h3 className={styles.cardTitle}>{shot.title}</h3>
                  <p className={styles.cardText}>{shot.action}</p>
                  {shot.camera && <p className={styles.cardText}>{shot.camera}</p>}
                  <p className={styles.cardText}>
                    {characters.find(({ value }) => value === shot.characterVersionId)?.label ?? copy.noCharacter}
                    {" · "}{t("shotSeconds", { seconds: shot.durationMs / 1000 })}
                  </p>
                  {canEdit && !universe.archivedAt && <details>
                    <summary>{editor.shotDetails}</summary>
                    <CreativeForm copy={copy} label={editor.save} path={`/api/v1/shots/${shot.id}`} edit={edit(shot.revision)} fields={[
                      { kind: "text", name: "title", label: copy.shotTitle, max: 120, initial: shot.title },
                      { kind: "textarea", name: "action", label: copy.action, max: 2000, initial: shot.action },
                      { kind: "text", name: "camera", label: copy.camera, max: 160, initial: shot.camera, optional: true },
                      { kind: "duration", name: "durationMs", label: copy.duration, initial: shot.durationMs / 1000 },
                      { kind: "reference", name: "characterVersionId", label: copy.character, options: characters, optional: true,
                        initial: shot.characterVersionId ?? undefined },
                    ]} />
                    <RemoveItem name={shot.title} revision={shot.revision} path={`/api/v1/shots/${shot.id}`} copy={editor} />
                  </details>}
                  {isOwner && !universe.archivedAt && generationAvailable() && plan.limits.individualShotRegeneration && <details>
                    <summary>{editor.generateShot}</summary>
                    <GenerateImage copy={generation} images={approvedImages} universeId={id} shotId={shot.id}
                      initialReference={references.characters.find(({ versionId }) => versionId === shot.characterVersionId)?.imageId ?? ""}
                      provider={generationMode} jobsPath={`/${locale}/studio/jobs`} premiumAvailable={plan.limits.premiumGeneration} />
                  </details>}
                  {canEdit && !universe.archivedAt && <DialogueEditor copy={{ title: dialogueCopy("title"), empty: dialogueCopy("empty"),
                    addLine: dialogueCopy("addLine"), editLine: dialogueCopy("editLine"), add: dialogueCopy("add"), save: dialogueCopy("save"),
                    delete: dialogueCopy("delete"), confirmDelete: dialogueCopy("confirmDelete"), speaker: dialogueCopy("speaker"),
                    text: dialogueCopy("text"), language: dialogueCopy("language"), voiceProfile: dialogueCopy("voiceProfile"),
                    voiceVersion: dialogueCopy("voiceVersion"), startMs: dialogueCopy("startMs"), endMs: dialogueCopy("endMs"),
                    timeHint: dialogueCopy("timeHint"), working: dialogueCopy("working"), saved: dialogueCopy("saved"),
                    failed: dialogueCopy("failed"), conflict: dialogueCopy("conflict"), fieldPlaceholder: editor.fieldPlaceholder }} lines={shot.dialogue}
                    shotDurationMs={shot.durationMs} shotId={shot.id} shotTitle={shot.title} storyId={story.id} storyLanguage={story.language} />}
                </li>
              ))}
            </ol>
            {canEdit && !universe.archivedAt && (
              <div className={styles.section}>
                <CreativeForm
                  copy={copy}
                  fields={[
                    { kind: "text", name: "title", label: copy.shotTitle, max: 120 },
                    { kind: "textarea", name: "action", label: copy.action, max: 2000 },
                    { kind: "text", name: "camera", label: copy.camera, max: 160, optional: true },
                    { kind: "duration", name: "durationMs", label: copy.duration },
                    { kind: "reference", name: "characterVersionId", label: copy.character, options: characters, optional: true },
                  ]}
                  label={copy.createShot}
                  path={`/api/v1/scenes/${scene.id}/shots`}
                />
              </div>
            )}
          </section>
        ))}
      </div>
      {isOwner && !universe.archivedAt && <RenderExport assets={assets.map((asset) => ({
        id: asset.id, name: asset.originalName ?? copy.stories, assetType: asset.assetType, durationMs: asset.durationMs,
      }))} copy={renderExport} universeId={id} enabled={plan.limits.sequencer}
        maxHeight={plan.limits.maxRenderHeight} maxDuration={plan.limits.maxRenderSeconds} />}
      {canEdit && !universe.archivedAt && (
        <section className={`${styles.panel} ${styles.section}`}>
          <h2 className={styles.cardTitle}>{copy.createScene}</h2>
          <div className={styles.section}>
            <CreativeForm
              copy={copy}
              fields={[
                { kind: "text", name: "title", label: copy.sceneTitle, max: 120 },
                { kind: "textarea", name: "summary", label: copy.description, max: 1000, optional: true },
                { kind: "reference", name: "locationVersionId", label: copy.location, options: locations, optional: true },
              ]}
              label={copy.createScene}
              path={`/api/v1/stories/${storyId}/scenes`}
            />
          </div>
        </section>
      )}
    </>
  );
}
