import Image from "next/image";
import { FieldCaption } from "@/app/form-fields";
import { getFormatter, getLocale, getMessages } from "next-intl/server";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import styles from "@/app/workspace.module.css";
import { assetQuery } from "@/modules/asset/library";
import { AssetMetadata } from "./asset-metadata";
import { browseAssets, listAssets } from "@/modules/asset/service";
import { getDatabase } from "@/db/client";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { CreativeAction } from "../creative-controls";
import { ownedUniverse } from "../owned-universe";
import { MediaUpload } from "./media-upload";
import { GenerateImage } from "./generate-image";
import { RenderExport } from "./render-export";

export default async function AssetsPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/assets">) {
  const [{ id }, copy, format, locale, search] = await Promise.all([params, getMessages(), getFormatter(), getLocale(), searchParams]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const isOwner = role === "owner";
  const canEdit = role !== "reviewer";
  const sanitized = Object.fromEntries(Object.entries(search).filter(([, value]) => typeof value === "string" && value !== ""));
  const parsed = assetQuery.safeParse(sanitized);
  const filter = parsed.success ? parsed.data : assetQuery.parse({});
  const [assets, plan, library] = await Promise.all([listAssets(ownerId, id), getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)), browseAssets(ownerId, id, filter)]);
  const images = assets.filter((asset) => asset.assetType === "image");
  return (
    <>
      <a className={styles.breadcrumb} href={path}>{universe.name}</a>
      <h1 className={styles.title}>{copy.assets.title}</h1>
      <p className={styles.intro}>{copy.assets.description}</p>
      {isOwner && !universe.archivedAt && (
        <section className={styles.panel} aria-label={copy.assets.upload}>
          <MediaUpload copy={copy.assets} universeId={id} />
        </section>
      )}
      {isOwner && !universe.archivedAt && generationAvailable() && (
        <GenerateImage universeId={id} premiumAvailable={plan.limits.premiumGeneration} provider={getGenerationProviderMode() === "fal" ? "fal" : "mock"}
          jobsPath={`/${locale}/studio/jobs`} copy={copy.generation}
          images={images.filter((image) => image.approvedAt).map((image) => ({
            id: image.id, title: image.originalName ?? copy.assets.title,
          }))} />
      )}
      {isOwner && !universe.archivedAt && <RenderExport assets={assets.map((asset) => ({
        id: asset.id, name: asset.originalName ?? copy.assets.title, assetType: asset.assetType, durationMs: asset.durationMs,
      }))} copy={copy.renderExport} universeId={id} enabled={plan.limits.sequencer}
        maxHeight={plan.limits.maxRenderHeight} maxDuration={plan.limits.maxRenderSeconds} />}
      {isOwner && <details className={styles.panel}>
        <summary>{copy.assets.exportZip}</summary>
        <form className={styles.form} method="get" action={`/api/v1/universes/${id}/exports/portable`}>
          <p>{copy.assets.exportZipHelp}</p>
          {assets.map((asset) => <label className={styles.checkRow} key={asset.id}>
            <input type="checkbox" name="asset" value={asset.id} /><FieldCaption>{asset.originalName}</FieldCaption>
          </label>)}
          <button className={styles.secondary} type="submit">{copy.assets.exportZip}</button>
        </form>
      </details>}
      <form className={styles.form} method="get">
        <label><FieldCaption>{copy.assets.search}</FieldCaption><input name="q" maxLength={120} defaultValue={filter.q} placeholder={copy.assets.searchPlaceholder} /></label>
        <label><FieldCaption>{copy.assets.mediaType}</FieldCaption><select name="type" defaultValue={filter.type ?? ""}>
          <option value="">{copy.assets.all}</option><option value="image">{copy.assets.image}</option>
          <option value="video">{copy.assets.video}</option><option value="audio">{copy.assets.audio}</option>
        </select></label>
        <label><FieldCaption>{copy.assets.source}</FieldCaption><select name="source" defaultValue={filter.source ?? ""}>
          <option value="">{copy.assets.all}</option><option value="upload">{copy.assets.upload}</option>
          <option value="mock">{copy.generation.mock}</option><option value="fal">fal.ai</option>
          <option value="render">MP4</option>
        </select></label>
        <label><FieldCaption>{copy.assets.tag}</FieldCaption><input name="tag" maxLength={32} defaultValue={filter.tag} placeholder={copy.assets.tagPlaceholder} /></label>
        <label><FieldCaption>{copy.assets.approval}</FieldCaption><select name="approved" defaultValue={filter.approved ?? ""}>
          <option value="">{copy.assets.all}</option><option value="yes">{copy.creative.approved}</option>
          <option value="no">{copy.creative.draft}</option>
        </select></label>
        <label className={styles.checkRow}><input name="archived" value="1" type="checkbox" defaultChecked={Boolean(filter.archived)} /><FieldCaption>{copy.assets.archived}</FieldCaption></label>
        <button className={styles.secondary} type="submit">{copy.assets.filter}</button>
      </form>
      {library.items.length === 0 && <p>{copy.assets.noResults}</p>}
      {library.items.length > 0 && (
        <div className={styles.grid}>
          {library.items.map((image) => {
            const source = `/api/v1/assets/${image.id}/content`;
            return (
              <article className={styles.panel} key={image.id}>
                {image.assetType === "image" ? <Image
                  alt={image.originalName ?? copy.assets.title} className={styles.assetImage}
                  height={image.height ?? 1} src={source} unoptimized width={image.width ?? 1}
                /> : image.assetType === "video" ? <video className={styles.assetImage} controls preload="metadata" src={source} />
                  : <audio controls preload="metadata" src={source} />}
                <p className={styles.cardText}>{image.title || image.originalName}</p>
                {image.tags.length > 0 && <p>{image.tags.join(" · ")}</p>}
                <p className={styles.cardText}>
                  {image.assetType === "image" ? image.approvedAt ? copy.creative.approved : copy.creative.draft : copy.assets[image.assetType]}
                  {image.generationJobId ? ` · ${image.renderSource === "mock" ? copy.generation.mock : copy.generation.providerFal}` : ""}
                  {" · "}{format.number(image.bytes / 1e6, { style: "unit", unit: "megabyte", maximumFractionDigits: 2 })}
                </p>
                <div className={styles.actions}>
                  <a className={styles.secondary} href={`${source}?download`}>{copy.assets.download}</a>
                  {canEdit && !universe.archivedAt && image.assetType === "image" && !image.approvedAt && (
                    <CreativeAction copy={copy.creative} label={copy.creative.approve} path={`/api/v1/asset-versions/${image.id}/approve`} />
                  )}
                </div>
                {canEdit && !universe.archivedAt && <AssetMetadata copy={copy.assets} asset={{
                  id: image.id, title: image.title, tags: image.tags, originPrompt: image.originPrompt,
                  originProvider: image.originProvider, archived: Boolean(image.archivedAt),
                }} />}
              </article>
            );
          })}
        </div>
      )}
      {library.nextCursor && <a className={styles.secondary} href={`?${new URLSearchParams({
        ...Object.fromEntries(Object.entries(sanitized).map(([key, value]) => [key, String(value)])), cursor: library.nextCursor,
      })}`}>{copy.assets.more}</a>}
    </>
  );
}
