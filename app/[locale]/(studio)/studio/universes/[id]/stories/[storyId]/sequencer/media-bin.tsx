import Image from "next/image";
import { useCallback, useRef, useState, type ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { MediaPreviewSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { notifyError } from "@/lib/ui/toast";
import { useBrowseUrl } from "@/app/browse-url";
import { timecode } from "@/modules/timeline/editing";
import { studioPath } from "@/modules/universe/preferences";
import type { Media } from "@/modules/timeline/assembly";
import type { TrackId } from "@/modules/timeline/composition";
import { contentUrl, type EditorProps } from "./editor-types";
import { Tool } from "./controls";
import styles from "./editor.module.css";

export function Thumbnail({ item, sourceMs = 0 }: { item: Media; sourceMs?: number }) {
  if (item.type === "audio") return <Icon name="audio" size={24} />;
  if (item.type === "video") {
    return <video src={contentUrl(item.id) + "#t=" + Math.max(0.001, sourceMs / 1000)} muted playsInline preload="metadata" draggable={false} />;
  }
  return <Image alt="" src={contentUrl(item.id)} width={144} height={80} unoptimized draggable={false} />;
}

type MediaBinProps = {
  project: EditorProps; media: Map<string, Media>; add: (item: Media, trackId: TrackId) => void; build: () => void;
  receive: (items: Media[], prepend?: boolean) => void; boardReady: boolean;
};

export function MediaBin({ project, media, add, build, receive, boardReady }: MediaBinProps) {
  const t = useTranslations("editor");
  const { params, push, replace } = useBrowseUrl();
  const rawType = params.get("type");
  const type: Media["type"] | "all" = rawType === "all" || rawType === "image" || rawType === "video" || rawType === "audio"
    ? rawType : project.mode === "audio" ? "audio" : "all";
  const query = params.get("q") ?? "";
  const updateSearch = useCallback((value: string) => replace({ q: value || null }, true), [replace]);
  const [poolIds, setPoolIds] = useState(project.poolIds);
  const poolKey = project.poolIds.join("\0");
  const [previousPoolKey, setPreviousPoolKey] = useState(poolKey);
  if (poolKey !== previousPoolKey) {
    setPreviousPoolKey(poolKey);
    setPoolIds(project.poolIds);
  }
  const [busy, setBusy] = useState(false);
  const [lane, setLane] = useState(1);
  const file = useRef<HTMLInputElement>(null);
  const items = poolIds.map((id) => media.get(id)).filter((item): item is Media => !!item);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    if (!selected) return;
    event.currentTarget.value = "";
    setBusy(true);
    const data = new FormData();
    data.set("file", selected);
    const kind = /\.(mp4|webm)$/i.test(selected.name) ? "video" : /\.(mp3|wav|aac|m4a)$/i.test(selected.name) ? "audio" : "image";
    const endpoint = kind === "image" ? "uploads" : `media?type=${kind}`;
    try {
      const response = await fetch(`/api/v1/universes/${project.projectId}/${endpoint}`, { method: "POST", body: data });
      if (!response.ok) throw new Error();
      const { data: saved }: { data: { id: string; durationMs: number | null; originalName: string } } = await response.json();
      receive([{ id: saved.id, durationMs: saved.durationMs, name: saved.originalName, type: kind, mock: false }], true);
      setPoolIds((previous) => [saved.id, ...previous]);
      push({ q: null, type: "all" }, true);
    } catch {
      notifyError(t("uploadError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.library}>
      <h2 className={styles.sectionTitle}><Icon name="folder" size={16} />{t("mediaPool")}</h2>
      <div className={styles.row}>
        <label className={styles.search}>
          <Icon name="search" size={15} />
          <BrowseSearchInput query={query} onSearch={updateSearch} placeholder={t("search")} label={t("search")} />
        </label>
        {project.owner && !project.archived && <>
          <Tool name="upload" label={t("upload")} disabled={busy} onClick={() => file.current?.click()} />
          <input hidden type="file" ref={file} onChange={upload} accept=".png,.jpg,.jpeg,.webp,.mp4,.webm,.mp3,.wav,.aac,.m4a" />
        </>}
        <Tooltip content={t("assets")}>
          <a aria-label={t("assets")} href={studioPath(project.path, "assets")}><Icon name="folder" size={16} /></a>
        </Tooltip>
      </div>
      <div className={styles.tabs}>
        {(["all", "video", "image", "audio"] as const).map((filter) => (
          <Tooltip key={filter} content={t(filter)}>
            <button aria-pressed={type === filter} aria-label={t(filter)} onClick={() => push({ type: filter }, true)}>
              {filter === "all" ? t(filter) : <Icon name={filter} size={16} />}
            </button>
          </Tooltip>
        ))}
        <span className={styles.spacer} />
        <Tooltip content={t("addTrack")}>
          <select aria-label={t("addTrack")} value={lane} onChange={(event) => setLane(Number(event.target.value))}>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{type === "all" ? "V/A" : type === "audio" ? "A" : "V"}{n}</option>)}
          </select>
        </Tooltip>
      </div>
      <div className={styles.libraryScroll}>
        <div className={styles.mediaGrid}>
          {busy && (
            <div className={styles.loadingMediaCard}>
              <MediaPreviewSkeleton kind="video" label={t("pending")} />
            </div>
          )}
          {items.map((item) => (
            <Tooltip key={item.id} content={item.name} wrapDisabled>
              <button draggable={project.canEdit}
                disabled={!project.canEdit} onClick={() => add(item, `${item.type === "audio" ? "A" : "V"}${lane}` as TrackId)}
                onDragStart={(event) => {
                  event.dataTransfer.setData("application/x-kisalora-asset", item.id);
                  event.dataTransfer.effectAllowed = "copy";
                }}>
                <span className="sr-only">{t("add", { name: "" }).trim()} </span>
                <div className={styles.thumbnail}>
                  <Thumbnail item={item} />
                  <i aria-hidden="true"><Icon name={item.type} size={12} />{item.durationMs && timecode(item.durationMs, false).slice(3)}</i>
                  {item.mock && <em aria-hidden="true">{t("mock")}</em>}
                </div>
                <span>{item.name}</span>
              </button>
            </Tooltip>
          ))}
        </div>
        {!items.length && (
          <StudioHubEmpty embedded headingLevel={3} icon="folder" title={t("mediaPool")} description={t("libraryEmpty")} />
        )}
        <StudioPagination
          compact
          page={project.mediaPage}
          totalPages={project.mediaTotalPages}
          total={project.mediaTotal}
          pageSize={project.mediaLimit}
          itemCount={items.length}
        />
      </div>
      <footer>
        {boardReady ? <Tool name="storyboard" text disabled={!project.canEdit} label={t("build")} onClick={build} />
          : <Tooltip content={t("noShots")}>
            <a href={studioPath(project.path, "storyboard", project.storyId)}>
              <Icon name="storyboard" />{t("board")}
            </a>
          </Tooltip>}
      </footer>
    </div>
  );
}
