import Image from "next/image";
import { getFormatter, getLocale, getMessages } from "next-intl/server";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import styles from "@/app/workspace.module.css";
import { listAssets } from "@/modules/asset/service";
import { getDatabase } from "@/db/client";
import { readUsage } from "@/modules/credit/usage";
import { CreativeAction } from "../creative-controls";
import { ownedUniverse } from "../owned-universe";
import { ImageUpload } from "./image-upload";
import { GenerateImage } from "./generate-image";
import { RenderExport } from "./render-export";

export default async function AssetsPage({ params }: PageProps<"/[locale]/studio/universes/[id]/assets">) {
  const [{ id }, copy, format, locale] = await Promise.all([params, getMessages(), getFormatter(), getLocale()]);
  const { ownerId, universe, path } = await ownedUniverse(id);
  const [assets, usage] = await Promise.all([listAssets(ownerId, id), readUsage(getDatabase(), ownerId)]);
  const images = assets.filter((asset) => asset.assetType === "image");
  return (
    <>
      <a className={styles.breadcrumb} href={path}>{universe.name}</a>
      <h1 className={styles.title}>{copy.assets.title}</h1>
      <p className={styles.intro}>{copy.assets.description}</p>
      {!universe.archivedAt && (
        <section className={styles.panel} aria-label={copy.assets.upload}>
          <ImageUpload copy={copy.assets} path={`/api/v1/universes/${id}/uploads`} />
        </section>
      )}
      {!universe.archivedAt && generationAvailable() && (
        <GenerateImage universeId={id} provider={getGenerationProviderMode() === "fal" ? "fal" : "mock"}
          jobsPath={`/${locale}/studio/jobs`} copy={copy.generation}
          images={images.filter((image) => image.approvedAt).map((image) => ({
            id: image.id, title: image.originalName ?? copy.assets.title,
          }))} />
      )}
      {!universe.archivedAt && <RenderExport assets={assets.map((asset) => ({
        id: asset.id, name: asset.originalName ?? copy.assets.title, assetType: asset.assetType, durationMs: asset.durationMs,
      }))} copy={copy.renderExport} universeId={id} enabled={usage.plan !== "explorer"}
        maxHeight={usage.plan === "creator" || usage.plan === "studio" ? 1080 : 720} />}
      {assets.length > 0 && (
        <div className={styles.grid}>
          {assets.map((image) => {
            const source = `/api/v1/assets/${image.id}/content`;
            return (
              <article className={styles.panel} key={image.id}>
                {image.assetType === "image" ? <Image
                  alt={image.originalName ?? copy.assets.title} className={styles.assetImage}
                  height={image.height ?? 1} src={source} unoptimized width={image.width ?? 1}
                /> : image.assetType === "video" ? <video className={styles.assetImage} controls preload="metadata" src={source} />
                  : <audio controls preload="metadata" src={source} />}
                <p className={styles.cardText}>{image.originalName}</p>
                <p className={styles.cardText}>
                  {image.assetType === "image" ? image.approvedAt ? copy.creative.approved : copy.creative.draft : copy.assets[image.assetType]}
                  {image.generationJobId ? ` · ${image.renderSource === "mock" ? copy.generation.mock : copy.generation.providerFal}` : ""}
                  {" · "}{format.number(image.bytes / 1e6, { style: "unit", unit: "megabyte", maximumFractionDigits: 2 })}
                </p>
                <div className={styles.actions}>
                  <a className={styles.secondary} href={`${source}?download`}>{copy.assets.download}</a>
                  {!universe.archivedAt && image.assetType === "image" && !image.approvedAt && (
                    <CreativeAction copy={copy.creative} label={copy.creative.approve} path={`/api/v1/asset-versions/${image.id}/approve`} />
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
