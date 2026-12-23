import { Suspense } from "react";
import Link from "next/link";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import { getFormatter, getMessages, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { assetQuery } from "@/modules/asset/library";
import { assetDetails, browseAssets, mediaIndex } from "@/modules/asset/service";
import { getDatabase } from "@/db/client";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { productionUsage } from "@/modules/story/usage";
import { universeId } from "@/modules/universe/schemas";
import { Backlinks } from "../backlinks";
import { CreativeAction } from "../creative-controls";
import { Still } from "../creative-ui";
import { ownedUniverse } from "../owned-universe";
import { ReferenceUsage } from "./reference-usage";
import { AssetMetadata } from "./asset-metadata";
import { GenerateImage } from "./generate-image";
import { MediaUpload } from "./media-upload";
import { RenderExport } from "./render-export";
import { AssetSearch } from "./asset-search";
import { AssetsAiTrigger } from "./ai-generate-trigger";
import { ResizableColumns } from "../resizable-panels";
import css from "../production.module.css";

type Asset = Awaited<ReturnType<typeof mediaIndex>>[number];

function familyOf(id: string, media: Asset[]) {
  const byId = new Map(media.map((row) => [row.id, row]));
  let root = byId.get(id);
  while (root?.parentAssetId) root = byId.get(root.parentAssetId);
  if (!root) return [];
  const children = Map.groupBy(media, (row) => row.parentAssetId);
  const family = [root];
  for (const row of family) family.push(...children.get(row.id) ?? []);
  return family;
}

export const instant = false;

export default async function AssetsPage({ params, searchParams }: PageProps<"/[locale]/studio/universes/[id]/assets">) {
  const [{ id, locale }, copy, format, search, t] = await Promise.all([params, getMessages(), getFormatter(), searchParams, getTranslations("production")]);
  const { ownerId, role, universe, path } = await ownedUniverse(id);
  const a = copy.assets;
  const editable = role !== "reviewer" && !universe.archivedAt;
  const owner = role === "owner" && editable;
  const query = Object.fromEntries(Object.entries(search).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]));
  const parsed = assetQuery.safeParse(query);
  const filter = parsed.success ? parsed.data : assetQuery.parse({});
  const selectedId = universeId.safeParse(query.asset);
  const [assets, plan, library, selected, usage] = await Promise.all([
    mediaIndex(ownerId, id), getDatabase().transaction((tx) => readEffectivePlan(tx, universe.ownerUserId)),
    browseAssets(ownerId, id, filter), selectedId.success ? assetDetails(ownerId, id, selectedId.data) : undefined,
    productionUsage(ownerId, id),
  ]);
  const current = selected ?? library.items[0];
  const active = assets.filter((row) => !row.archivedAt);
  const folders = [...new Set(active.map((row) => row.folder).filter(Boolean))].sort();
  const name = (row: Asset) => row.title || row.originalName || row.id;
  function href(changes: Record<string, string | null>) {
    const params = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    return path + "/assets?" + params;
  }
  const src = current && "/api/v1/assets/"+current.id+"/content";
  const family = current ? familyOf(current.id, assets) : [];
  const approvedImages = active.filter((row) => row.assetType === "image" && row.approvedAt).map((row) => ({ id: row.id, title: name(row) }));
  const aiProvider = getGenerationProviderMode() === "fal" ? "fal" as const : "mock" as const;
  return <section className={css.workspace}>
    <header className={css.tools}><Icon name="layers" /><h1>{a.title}</h1><span className={css.grow} />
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
      <Link className={css.btn} href={`${path}/ai`}><Icon name="sparkles" size={15} />AI Studio</Link>
      <Suspense fallback={<ContentSkeleton className={css.searchLoading} label={copy.studio.loading}>
        <SkeletonBlock className={css.searchLoadingBlock} />
      </ContentSkeleton>}><AssetSearch initial={filter.q} label={a.search} placeholder={a.searchPlaceholder} /></Suspense>
    </header>
    <ResizableColumns
      storageKey="assets"
      left={{
        title: t("library"),
        icon: "folder",
        defaultWidth: 252,
        minWidth: 185,
        maxWidth: 420,
        content: (
          <div className={css.stack}>
            <nav className={css.rail}>
              <Link className={css.item} href={href({ folder: null, asset: null, cursor: null, archived: null })} aria-current={!filter.folder && !filter.archived || undefined}>
                <Icon name="grid" size={16} />{a.all}<small className={css.end}>{active.length}</small></Link>
              {folders.map((folder) => <Link key={folder} className={css.item} href={href({ folder, asset: null, cursor: null, archived: null })}
                aria-current={filter.folder === folder || undefined}><Icon name="folder" size={16} />{folder}</Link>)}
              <Link className={css.item} href={href({ archived: "1", asset: null, cursor: null, folder: null })} aria-current={!!filter.archived || undefined}>
                <Icon name="archive" size={16} />{a.archived}</Link>
            </nav>
            <details className={css.separate} open={!!(filter.source || filter.tag || filter.approved)}>
              <summary>{a.filter}</summary><form className={css.tight} method="get">
                {["archived","q","folder","type"].map((key) => query[key] && <input type="hidden" name={key} key={key} value={query[key]} />)}
                <label><FieldCaption>{a.source}</FieldCaption><select name="source" defaultValue={filter.source ?? ""}><option value="">{a.all}</option>
                  <option value="upload">{a.upload}</option><option value="mock">{copy.generation.mock}</option>
                  <option value="fal">fal.ai</option><option value="render">MP4</option></select></label>
                <label><FieldCaption>{a.tag}</FieldCaption><input name="tag" defaultValue={filter.tag} maxLength={32} placeholder={a.tagPlaceholder} /></label>
                <label><FieldCaption>{a.approval}</FieldCaption><select name="approved" defaultValue={filter.approved ?? ""}><option value="">{a.all}</option>
                  <option value="yes">{copy.creative.approved}</option><option value="no">{copy.creative.draft}</option></select></label>
                <button className={css.btn}>{a.filter}</button>
              </form>
            </details>
            {owner && <details className={css.separate} open={!active.length}><summary>{a.upload}</summary>
              <p className={css.muted}>{a.description}</p><MediaUpload copy={a} universeId={id} /></details>}
            {role === "owner" && <details className={css.separate}><summary>{a.exportZip}</summary>
              <form className={css.tight} method="get" action={`/api/v1/universes/${id}/exports/portable`}>
                <p className={css.muted}>{a.exportZipHelp}</p>
                {active.map((row) => <label className={css.choice} key={row.id}><input type="checkbox" name="asset" value={row.id} />{name(row)}</label>)}
                <button className={css.btn}>{a.exportZip}</button>
              </form></details>}
          </div>
        ),
      }}
      center={
        <div className={css.stage}><div className={css.stack}>
        <nav className={css.tabs} aria-label={a.mediaType}>{([undefined,"image","video","audio"] as const).map((type) =>
          <Link className={css.tab} key={type ?? "all"} href={href({ type: type ?? null, cursor: null, asset: null })}
            aria-current={filter.type === type || undefined}>{type ? a[type] : a.all}</Link>)}</nav>
        <div className={css.gallery}>{library.items.map((row) => <Link className={css.tile} key={row.id} href={href({ asset: row.id })}
          aria-current={current?.id === row.id || undefined} prefetch={false}>
          <span className={css.frame}>{row.assetType === "image" ? <Still id={row.id} alt="" /> :
            row.assetType === "video" ? <video muted preload="metadata" src={`/api/v1/assets/${row.id}/content`} /> : <Icon name="audio" size={34} />}
            <span className={css.badge}>{a[row.assetType]}{row.durationMs
              ? ` · ${format.number(row.durationMs / 1000, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: 1 })}`
              : ""}</span></span>
          <strong className={css.ellipsis}>{name(row)}</strong><small>{row.renderSource === "mock" ? copy.generation.mock+" · " : ""}
            {row.approvedAt ? copy.creative.approved : copy.creative.draft}</small>
        </Link>)}</div>
        {!library.items.length && <div className={css.empty}><Icon name="layers" size={38} /><p>{a.noResults}</p></div>}
        {library.nextCursor && <Link className={css.btn} href={href({ cursor: library.nextCursor, asset: null })}>{a.more}</Link>}
        {owner && <section className={css.separate}><h2>{t("mediaTools")}</h2>
          {generationAvailable() && <details><summary>{copy.generation.title}</summary><GenerateImage universeId={id} premiumAvailable={plan.limits.premiumGeneration}
            provider={getGenerationProviderMode() === "fal" ? "fal" : "mock"} jobsPath={`/${locale}/studio/jobs`} copy={copy.generation}
            images={active.filter((row) => row.assetType === "image" && row.approvedAt).map((row) => ({ id: row.id, title: name(row) }))} /></details>}
          <details><summary>{t("quickRender")}</summary><RenderExport assets={active.map((row) => ({
            id: row.id, name: name(row), assetType: row.assetType, durationMs: row.durationMs,
          }))} copy={copy.renderExport} universeId={id} enabled={plan.limits.sequencer && plan.limits.renders > 0}
            maxHeight={plan.limits.maxRenderHeight} maxDuration={plan.limits.maxRenderSeconds} /></details>
        </section>}
      </div></div>
      }
      right={{
        title: t("inspector"),
        icon: "sliders",
        defaultWidth: 356,
        minWidth: 250,
        maxWidth: 540,
        content: (
          <div className={css.stack}>
            {current && src ? <>
              <div className={css.viewer}>{current.assetType === "image" ? <Still id={current.id} alt={name(current)} />
                : current.assetType === "video" ? <video controls preload="metadata" src={src} aria-label={name(current)} />
                  : <audio controls src={src} aria-label={name(current)} />}</div>
              <div><h2>{name(current)}</h2><p className={css.muted}>{current.mime} · {format.number(current.bytes/1e6, { style: "unit", unit: "megabyte", maximumFractionDigits: 2 })}
                {current.width && current.height ? ` · ${current.width} × ${current.height}` : ""}</p>
                <p className={css.muted}>{current.tags.join(" · ")}</p></div>
              <div className={css.row}><a className={css.btn} href={src+"?download"}><Icon name="download" size={15} />{a.download}</a>
                {editable && !current.archivedAt && !current.approvedAt && <CreativeAction copy={copy.creative} label={copy.creative.approve}
                  path={`/api/v1/asset-versions/${current.id}/approve`} />}</div>
              {editable && <AssetMetadata key={current.id} asset={{ ...current, archived: !!current.archivedAt }} copy={a}
                parents={assets.filter((row) => row.assetType === current.assetType && row.createdAt < current.createdAt).map((row) => ({ id: row.id, name: name(row) }))} />}
              <section className={css.separate}><h3>{t("versions")} · {family.length}</h3>
                {family.map((row) => <Link className={css.item} key={row.id} href={href({ asset: row.id })} aria-current={row.id === current.id || undefined}>
                  <Icon name="history" size={14} />{name(row)}</Link>)}</section>
              <ReferenceUsage actorId={ownerId} projectId={id} assetId={current.id} path={path} />
              <Backlinks path={path} usage={usage.filter((row) => row.media.includes(current.id))} />
            </> : <p className={css.muted}>{t("noAsset")}</p>}
          </div>
        ),
      }}
    />
  </section>;
}
