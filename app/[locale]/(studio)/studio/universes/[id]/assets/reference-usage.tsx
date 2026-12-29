import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Icon, type IconName } from "@/app/studio-icon";
import { listReferences } from "@/modules/story/references";
import { mediaTimelineUsage } from "@/modules/story/usage";
import { listWorldRecords } from "@/modules/world/service";
import css from "../production.module.css";

export async function ReferenceUsage({ actorId, projectId, assetId, path }: {
  actorId: string; projectId: string; assetId: string; path: string;
}) {
  const [t, refs, world, timelines] = await Promise.all([getTranslations("production"),
    listReferences(actorId, projectId), listWorldRecords(actorId, projectId), mediaTimelineUsage(actorId, projectId, assetId)]);
  const references: { title: string; href: string; icon: IconName }[] = [];
  for (const person of refs.characters) {
    if (
      person.imageId === assetId
      || person.profile.videoIdAssetId === assetId
      || person.profile.referenceImageIds?.includes(assetId)
      || person.slots.some((row) => row.assetId === assetId)
      || person.profile.gallery?.some((row) => row.imageId === assetId || row.referenceImageIds?.includes(assetId))
    ) {
      references.push({
        title: `${person.name} · v${person.version}`,
        icon: "user",
        href: `${path}/characters?character=${person.id}&version=${person.versionId}`,
      });
    }
  }
  for (const place of refs.locations) {
    if (place.imageId === assetId || place.details.referenceImageIds?.includes(assetId)) {
      references.push({
        title: `${place.name} · v${place.version}`,
        icon: "mapPin",
        href: `${path}/places?place=${place.id}`,
      });
    }
  }
  for (const row of world) {
    for (const version of row.versions) {
      if (version.referenceId === assetId || version.details.referenceImageIds?.includes(assetId)) {
        references.push({
          title: `${version.title} · v${version.version}`,
          icon: "book",
          href: `${path}/world?record=${row.id}`,
        });
      }
    }
  }
  return <>
    {!!references.length && <section className={css.separate}><h3>{t("referenceUsage")}</h3>
      {references.map((row) => <Link key={row.href} className={css.item} href={row.href}>
        <Icon name={row.icon} size={15} />{row.title}</Link>)}</section>}
    {!!timelines.length && <section className={css.separate}><h3>{t("timelineUsage")}</h3>
      {timelines.map((row) => <Link key={row.id} className={css.item} href={path+"/stories/"+row.id+"/sequencer"}>
        <Icon name="scissors" size={15} />{row.title}</Link>)}</section>}
  </>;
}
