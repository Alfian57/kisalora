import { Suspense } from "react";
import { BrowseLink } from "@/app/browse-link";
import { SkeletonBlock } from "@/app/content-skeleton";
import { getFormatter, getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { assetQuery } from "@/modules/asset/library";
import { assetDetails, browseAssets, getAssetProvenance, mediaIndex } from "@/modules/asset/service";
import { getDatabase } from "@/db/client";
import { computeAiCapabilityFlags } from "@/modules/generation/provider-availability";
import { listModels } from "@/modules/generation/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { productionUsage } from "@/modules/story/usage";
import { universeId } from "@/modules/universe/schemas";
import { Backlinks } from "../backlinks";
import { CreativeAction } from "../creative-controls";
import { Still } from "../creative-ui";
import { ownedUniverse } from "../owned-universe";
import { ReferenceUsage } from "./reference-usage";
import { QueueExportButton } from "./queue-export-button";
import { AssetsAiTrigger } from "./ai-generate-trigger";
import { AssetColumns } from "./asset-columns";
import { AssetHeaderDialogs } from "./asset-header-dialogs";
import type { ActiveAssetFilter } from "./asset-gallery-stage";
import type { PreviewAssetItem } from "./asset-preview-dialog";
import css from "../production.module.css";

type Asset = Awaited<ReturnType<typeof mediaIndex>>[number];
type DetailedAsset = Awaited<ReturnType<typeof browseAssets>>["items"][number];

export const instant = false;

export default async function AssetsPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/assets">) {
  const [{ id }, copy, format, search, t] = await Promise.all([params, getMessages(), getFormatter(), searchParams, getTranslations("production")]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const a = copy.assets;
  const editable = role !== "reviewer" && !universe.archivedAt;
  const owner = role === "owner" && editable;
  const query = Object.fromEntries(Object.entries(search).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]));
  const parsed = assetQuery.safeParse(query);
  const filter = parsed.success ? parsed.data : assetQuery.parse({});
  const selectedId = universeId.safeParse(query.asset);
  const [assets, plan, library, selected, usage, activeModels] = await Promise.all([
    mediaIndex(ownerId, id), getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)),
    browseAssets(ownerId, id, filter), selectedId.success ? assetDetails(ownerId, id, selectedId.data) : undefined,
    productionUsage(ownerId, id),
    listModels(getDatabase()),
  ]);
  const aiCapabilities = computeAiCapabilityFlags(activeModels);
  const current = selected ?? library.items[0];
  const provenance = current ? await getAssetProvenance(ownerId, id, current.id).catch(() => null) : null;
  const active = assets.filter((row) => !row.archivedAt);
  const archivedAssets = assets.filter((row) => Boolean(row.archivedAt));
  const activeBytes = active.reduce((sum, row) => sum + row.bytes, 0);
  const archivedBytes = archivedAssets.reduce((sum, row) => sum + row.bytes, 0);
  const fmtMb = (bytes: number) =>
    format.number(bytes / 1e6, { style: "unit", unit: "megabyte", maximumFractionDigits: 2 });
  const folders = [...new Set(active.map((row) => row.folder).filter(Boolean))].sort();
  const name = (row: Pick<Asset, "id" | "title" | "originalName">) => row.title || row.originalName || row.id;
  function href(changes: Record<string, string | null>) {
    const params = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    return path + "/assets?" + params;
  }
  const formatMetaLine = (row: DetailedAsset) =>
    `${row.mime ?? ""} · ${format.number(row.bytes / 1e6, { style: "unit", unit: "megabyte", maximumFractionDigits: 2 })}${row.width && row.height ? ` · ${row.width} × ${row.height}` : ""}`;
  const formatDuration = (durationMs: number | null) =>
    durationMs
      ? format.number(durationMs / 1000, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: 1 })
      : "";
  const toPreviewItem = (row: DetailedAsset): PreviewAssetItem => ({
    id: row.id,
    name: name(row),
    assetType: row.assetType,
    mime: row.mime ?? "",
    metaLine: formatMetaLine(row),
    durationLabel: formatDuration(row.durationMs),
    approved: Boolean(row.approvedAt),
    archived: Boolean(row.archivedAt),
    mock: row.renderSource === "mock",
    detailHref: href({ asset: row.id }),
  });

  const src = current && `/api/v1/assets/${current.id}/content`;
  const approvedImages = active.filter((row) => row.assetType === "image" && row.approvedAt).map((row) => ({ id: row.id, title: name(row) }));
  const aiProvider = getGenerationProviderMode() === "live" ? "live" as const : "mock" as const;
  const metaLine = current ? formatMetaLine(current) : "";
  const parents = current
    ? assets
        .filter((row) => row.assetType === current.assetType && row.createdAt < current.createdAt)
        .map((row) => ({ id: row.id, name: name(row) }))
    : [];

  const galleryItems = library.items.map(toPreviewItem);
  const currentPreviewItem = current ? toPreviewItem(current) : null;
  const typeTabs = ([undefined, "image", "video", "audio"] as const).map((type) => ({
    key: type ?? "all",
    label: type ? a[type] : a.all,
    active: filter.type === type,
  }));

  const sourceLabels: Record<string, string> = {
    upload: a.upload,
    mock: copy.generation.mock,
    elevenlabs: "ElevenLabs",
    vertex: "Vertex AI",
    alibaba: a.sourceAlibaba,
    nexabot: a.sourceNexabot,
    render: "MP4",
  };
  const activeFilters: ActiveAssetFilter[] = [
    ...(filter.source ? [{ key: "source" as const, label: `${a.source}: ${sourceLabels[filter.source] ?? filter.source}` }] : []),
    ...(filter.tag ? [{ key: "tag" as const, label: `${a.tag}: ${filter.tag}` }] : []),
    ...(filter.approved ? [{ key: "approved" as const, label: `${a.approval}: ${filter.approved === "yes" ? copy.creative.approved : copy.creative.draft}` }] : []),
  ];

  return (
    <section className={css.workspace}>
      <header className={css.tools}>
        <Icon name="layers" />
        <h1>{a.title}</h1>
        <span className={css.grow} />
        <div className={css.row} data-tour="assets-actions">
          <Suspense
            fallback={(
              <div className={css.row} aria-hidden="true">
                <SkeletonBlock className={css.loadingAction} />
                <SkeletonBlock className={css.loadingAction} />
              </div>
            )}
          >
            <AssetHeaderDialogs
              universeId={id}
              canUpload={owner}
              filter={{
                source: filter.source ?? "",
                tag: filter.tag,
                approved: filter.approved ?? "",
              }}
              copy={a}
              generationMockLabel={copy.generation.mock}
              approvedLabel={copy.creative.approved}
              draftLabel={copy.creative.draft}
            />
          </Suspense>
          <QueueExportButton universeId={id} copy={copy.exportQueue} />
          {owner && generationAvailable() && (
            <AssetsAiTrigger
              universeId={id}
              path={path}
              planCode={plan.code}
              limits={plan.limits}
              provider={aiProvider}
              editable={editable}
              images={approvedImages}
            />
          )}
        </div>
      </header>
      <AssetColumns
        universeId={id}
        leftTitle={t("library")}
        leftContent={
          <div className={css.stack}>
            <nav className={css.rail}>
              <BrowseLink className={css.item} changes={{ folder: null, asset: null, archived: null }} resetCursor aria-current={!filter.folder && !filter.archived || undefined}>
                <Icon name="grid" size={16} />{a.all}<small className={css.end}>{active.length}</small>
              </BrowseLink>
              {folders.map((folder) => (
                <BrowseLink
                  key={folder}
                  className={css.item}
                  changes={{ folder, asset: null, archived: null }}
                  resetCursor
                  aria-current={filter.folder === folder || undefined}
                >
                  <Icon name="folder" size={16} />{folder}
                </BrowseLink>
              ))}
              <BrowseLink className={css.item} changes={{ archived: "1", asset: null, folder: null }} resetCursor aria-current={!!filter.archived || undefined}>
                <Icon name="archive" size={16} />{a.archived}<small className={css.end}>{archivedAssets.length}</small>
              </BrowseLink>
            </nav>
            <p className={css.muted} style={{ fontSize: "0.78rem", margin: 0 }}>
              {a.storageBreakdown.replace("{active}", fmtMb(activeBytes)).replace("{archived}", fmtMb(archivedBytes))}
            </p>
          </div>
        }
        galleryItems={galleryItems}
        currentPreviewItem={currentPreviewItem}
        typeTabs={typeTabs}
        searchInitial={filter.q}
        activeFilters={activeFilters}
        folders={folders}
        archivedView={Boolean(filter.archived)}
        pagination={{
          page: library.page,
          totalPages: library.totalPages,
          total: library.total,
          limit: library.limit,
        }}
        loadingLabel={copy.studio.loading}
        generationMockLabel={copy.generation.mock}
        approvedLabel={copy.creative.approved}
        draftLabel={copy.creative.draft}
        inspectorTitle={t("inspector")}
        inspectorMediaSlot={
          current && src ? (
            <div className={css.viewer}>
              {current.assetType === "image" ? (
                <Still id={current.id} alt={name(current)} />
              ) : current.assetType === "video" ? (
                <video controls preload="metadata" src={src} aria-label={name(current)} />
              ) : (
                <audio controls src={src} aria-label={name(current)} />
              )}
            </div>
          ) : null
        }
        inspectorActionsSlot={
          current && src ? (
            <>
              <a className={css.btn} href={`${src}?download`}>
                <Icon name="download" size={15} />{a.download}
              </a>
              {editable && !current.archivedAt && !current.approvedAt && (
                <CreativeAction
                  copy={copy.creative}
                  label={copy.creative.approve}
                  path={`/api/v1/asset-versions/${current.id}/approve`}
                />
              )}
            </>
          ) : null
        }
        inspectorFooterSlot={
          current ? (
            <>
              <ReferenceUsage actorId={ownerId} projectId={id} assetId={current.id} path={path} />
              <Backlinks path={path} usage={usage.filter((row) => row.media.includes(current.id))} />
              {provenance && (
                <section aria-label={copy.lipSync.provenanceTitle} style={{ marginTop: "0.75rem", fontSize: "0.84rem", display: "grid", gap: "0.35rem" }}>
                  <strong>{copy.lipSync.provenanceTitle}</strong>
                  {provenance.upstream.length === 0 && provenance.downstream.length === 0 ? (
                    <p style={{ margin: 0, opacity: 0.72 }}>{copy.lipSync.provenanceEmpty}</p>
                  ) : (
                    <>
                      {provenance.upstream.length > 0 && (
                        <div>
                          <span>{copy.lipSync.provenanceUpstream}: </span>
                          {provenance.upstream.map((u) => (
                            <BrowseLink key={u.id} changes={{ asset: u.assetId }} style={{ marginRight: "0.5rem" }}>
                              {u.title || u.assetId.slice(0, 8)} ({u.relation})
                            </BrowseLink>
                          ))}
                        </div>
                      )}
                      {provenance.downstream.length > 0 && (
                        <div>
                          <span>{copy.lipSync.provenanceDownstream}: </span>
                          {provenance.downstream.map((d) => (
                            <BrowseLink key={d.id} changes={{ asset: d.assetId }} style={{ marginRight: "0.5rem" }}>
                              {d.title || d.assetId.slice(0, 8)} ({d.relation})
                            </BrowseLink>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </section>
              )}
            </>
          ) : null
        }
        currentAsset={
          current ? {
            id: current.id,
            assetType: current.assetType,
            displayName: name(current),
            title: current.title,
            tags: current.tags,
            originPrompt: current.originPrompt,
            originProvider: current.originProvider,
            archived: Boolean(current.archivedAt),
            approved: Boolean(current.approvedAt),
            folder: current.folder,
            parentAssetId: current.parentAssetId,
            metaLine,
          } : null
        }
        parents={parents}
        copy={a}
        editable={editable}
        isOwner={owner}
        canInpaint={owner && generationAvailable() && aiCapabilities.maskInpaint}
        provider={aiProvider}
      />
    </section>
  );
}
