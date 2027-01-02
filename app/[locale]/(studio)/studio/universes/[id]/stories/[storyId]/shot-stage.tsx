import Link from "next/link";
import { getTranslations, getMessages } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { terminalStatuses } from "@/modules/generation/contracts";
import { listVoiceProfiles } from "@/modules/voice/service";
import { castIds } from "@/modules/story/production";
import { readContinuity } from "@/modules/story/checks";
import { generatedTakes } from "@/modules/story/usage";
import { studioPath } from "@/modules/universe/preferences";
import type { mediaIndex } from "@/modules/asset/service";
import type { Person } from "../../reference-data";
import { GenerateImage, type GeneratorOptions } from "../../assets/generate-image";
import { CreativeAction } from "../../creative-controls";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { Still } from "../../creative-ui";
import { FollowTakes, Review } from "./shot-review";
import { ShotPreviewActions } from "./shot-preview-actions";
import { TakeSelection } from "./take-selection";
import { DialogueEditor } from "./dialogue-editor";
import type { Board, Shot } from "./shot-form";
import css from "../../production.module.css";

type Asset = Awaited<ReturnType<typeof mediaIndex>>[number];

function Frame({ asset, title }: { asset: Asset; title: string }) {
  const src = `/api/v1/assets/${asset.id}/content`;
  return <div className={css.viewer}>{asset.assetType === "image" ? <Still id={asset.id} alt={title} />
    : asset.assetType === "video" ? <video controls preload="metadata" aria-label={title} src={src} />
      : <audio controls preload="none" aria-label={title} src={src} />}</div>;
}

export async function ShotStage({ actorId, path, editable, story, shot, people, media, generator, shotAiLocked = false, videoPreviewAllowed = true, planCode = "explorer", voiceMode }: {
  actorId: string; path: string; editable: boolean; story: Board; shot: Shot; people: Person[]; media: Asset[];
  generator?: GeneratorOptions; shotAiLocked?: boolean; videoPreviewAllowed?: boolean; planCode?: string; voiceMode: boolean;
}) {
  const [t, ai, copy, check, jobs, voiceProfiles] = await Promise.all([
    getTranslations("production"), getTranslations("aiStudio"), getMessages(), readContinuity(actorId, shot.id), generatedTakes(actorId, story.universeId, shot.id), listVoiceProfiles(actorId, story.universeId),
  ]);
  const selected =
    shot.production.videoId
    ?? shot.production.pictureId
    ?? shot.production.previewVideoId
    ?? shot.production.previewPictureId;
  const preview = media.find((row) => row.id === selected);
  const cast = people.filter((person) => castIds(shot).includes(person.versionId));
  const takes = new Set([
    shot.production.pictureId,
    shot.production.videoId,
    shot.production.previewPictureId,
    shot.production.previewVideoId,
    ...shot.production.takeIds ?? [],
    ...jobs.map((job) => job.assetId),
  ]);
  const available = media.filter((item) => takes.has(item.id));
  const audio = media.filter((item) => !item.archivedAt && item.approvedAt && item.assetType === "audio").map((item) => ({
    value: item.id, label: item.title || item.originalName || item.id,
  }));
  const assetPath = studioPath(path, "assets");
  return <div className={css.stack}>
    {!voiceMode && (preview ? <Frame asset={preview} title={shot.title} /> :
      <Link className={css.viewer} href={assetPath}>
        <StudioHubEmpty embedded headingLevel={3} icon="image" title={t("noMedia")} />
      </Link>)}
    {!voiceMode && (
      <ShotPreviewActions
        shotId={shot.id}
        sceneId={shot.sceneId}
        shotTitle={shot.title}
        shotPrompt={shot.visualPrompt || shot.action || shot.title}
        shotDurationMs={shot.durationMs}
        characterVersionId={shot.characterVersionId}
        characterPosture={shot.production.characterPosture}
        scaleAnchorNote={shot.production.scaleAnchorNote}
        cameraAngle={shot.production.cameraAngle}
        lighting={shot.production.lighting}
        pictureId={shot.production.pictureId}
        videoId={shot.production.videoId}
        previewPictureId={shot.production.previewPictureId}
        previewVideoId={shot.production.previewVideoId}
        editable={editable}
        canGenerate={Boolean(generator) && videoPreviewAllowed}
        planCode={planCode}
        provider={generator?.provider ?? "mock"}
      />
    )}
    {editable ? <DialogueEditor key={`dialogue-${shot.id}`} lines={shot.dialogue} shotId={shot.id} storyId={story.id} shotTitle={shot.title}
      storyLanguage={story.language} shotDurationMs={shot.durationMs} initialOpen={voiceMode}
      copy={{ ...copy.dialogue, fieldPlaceholder: copy.storyEditor.fieldPlaceholder }} audio={audio} generator={generator}
      cast={cast.map(({ id, name, profile }) => {
        const linked = voiceProfiles.items.find((voice) => voice.characters.some((character) => character.id === id));
        const active = linked?.versions.find((version) => version.id === linked.activeVersionId && version.approvedAt);
        return { name, code: active && linked ? linked.code : profile.voiceProfileCode ?? "default", version: active?.version ?? profile.voiceProfileVersion ?? 1 };
      })} />
      : shot.dialogue.length > 0 ? shot.dialogue.map((line) => <section key={line.id} className={css.tight}><p><strong>{line.speaker}</strong> · {line.text}</p>
        <small>{line.startMs}–{line.endMs} ms · {line.spokenLanguage}</small>
        {line.audioId && <audio controls preload="none" aria-label={line.speaker} src={`/api/v1/assets/${line.audioId}/content`} />}</section>)
      : <StudioHubEmpty embedded headingLevel={3} icon="mic" title={copy.dialogue.title} description={copy.dialogue.empty} />}
    <Review shotId={shot.id} warnings={check.warnings} editable={editable} />
    <details><summary>{t("context")}</summary><p className={css.text}>{check.prompt}</p></details>
    {generator && <GenerateImage {...generator} previousTailFrameId={check.previousTailFrameId ?? undefined} key={`generator-${shot.id}`} />}
    {!generator && shotAiLocked && (
      <section className={css.panel}>
        <h3 className={css.row}><Icon name="lock" size={16} />{ai("lockedTitle")}</h3>
        <p className={css.muted}>{ai("lockedBody", { plan: planCode })}</p>
      </section>
    )}
    {jobs.some((job) => !terminalStatuses.has(job.status)) && <FollowTakes />}
    {jobs.length > 0 && <div className={css.tight}>
      {jobs.slice(-5).reverse().map((job) => <p className={css.muted} key={job.jobId}>
        {job.code} · {job.provider === "mock"
          ? copy.generation.mock
          : job.provider === "elevenlabs"
            ? copy.generation.providerElevenLabs
            : job.provider === "vertex"
              ? "Vertex AI"
              : job.provider === "alibaba"
                ? "Alibaba Model Studio"
                : job.provider === "nexabot"
                  ? "NexaBot"
                  : "LLM"} · {copy.generation.status[job.status]} · {copy.generation.cost} {job.credits}
      </p>)}
    </div>}
    {available.length > 0 && <>
      <h3>{t("compare")}</h3>
      <div className={css.cards}>{available.map((asset) => <article className={css.tight} key={asset.id}>
        <Frame asset={asset} title={asset.title || asset.originalName || shot.title} />
        <Link className={css.muted} href={assetPath+"?asset="+asset.id}>
          {asset.title || asset.originalName} · {asset.approvedAt ? copy.creative.approved : copy.creative.draft}
          {asset.renderSource === "mock" && " · "+copy.generation.mock}
        </Link>
        {editable && asset.approvedAt && !asset.archivedAt && <TakeSelection shot={shot} assetId={asset.id} kind={asset.assetType} />}
        {editable && !asset.approvedAt && !asset.archivedAt && <CreativeAction copy={copy.creative} label={t("approveMedia")}
          path={`/api/v1/asset-versions/${asset.id}/approve`} />}
      </article>)}</div>
    </>}
  </div>;
}
