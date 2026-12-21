import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import type { Usage } from "./reference-data";
import css from "./production.module.css";

export function Backlinks({ usage, path }: { usage: Usage; path: string }) {
  const t = useTranslations("production");
  return <section className={css.tight}>
    <h3 className={css.row}><Icon name="link" size={15} />{t("usage")} · {usage.length}</h3>
    {!usage.length && <p className={css.muted}>{t("unused")}</p>}
    {usage.map((row) => <Link key={row.shotId ?? row.sceneId} className={css.item} prefetch={false}
      href={`${path}/stories/${row.storyId}?scene=${row.sceneId}${row.shotId ? "&shot=" + row.shotId : ""}`}>
      <Icon name="storyboard" />
      <span><strong>{row.shot ?? row.scene}</strong><small>{row.story} · {row.scene}</small></span>
      <span className={css.end}><Icon name="arrowRight" size={15} /></span>
    </Link>)}
  </section>;
}
