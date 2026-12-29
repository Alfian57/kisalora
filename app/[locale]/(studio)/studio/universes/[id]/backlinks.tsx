import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import type { Usage } from "./reference-data";
import css from "./production.module.css";

export function Backlinks({ usage, path }: { usage: Usage; path: string }) {
  const t = useTranslations("production");
  return <section className={css.tight}>
    <h3 className={css.row}><Icon name="link" size={15} />{t("usage")} · {usage.length}</h3>
    {!usage.length && <StudioHubEmpty embedded headingLevel={3} icon="link" title={t("unused")} />}
    {usage.map((row) => <Link key={row.shotId ?? row.sceneId} className={css.backlinkItem} prefetch={false}
      href={`${path}/stories/${row.storyId}?scene=${row.sceneId}${row.shotId ? "&shot=" + row.shotId : ""}`}>
      <span className={css.backlinkHead}>
        <Icon name="storyboard" size={16} />
        <strong className={css.backlinkTitle}>{row.shot ?? row.scene}</strong>
      </span>
      <small className={css.backlinkMeta}>{row.story} · {row.scene}</small>
    </Link>)}
  </section>;
}
