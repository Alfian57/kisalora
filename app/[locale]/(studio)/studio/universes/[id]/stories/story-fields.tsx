"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { EditForm, Field } from "../creative-ui";
import css from "../production.module.css";

export function Numbering({ season, episode, isSeries }: { season: number; episode: number; isSeries: boolean }) {
  const t = useTranslations("production");
  const [serial, setSerial] = useState(isSeries);
  return <>
    <label className={css.choice}><input type="checkbox" checked={serial} onChange={(e) => setSerial(e.target.checked)} /><FieldCaption>{t("serial")}</FieldCaption></label>
    {serial && <div className={css.pair}>
      <Field name="season" title={t("season")} value={season} number={1} max={9999} required />
      <Field name="episode" title={t("episode")} value={episode} number={1} max={9999} required />
    </div>}
  </>;
}

export function storyFields(data: FormData) {
  return {
    title: data.get("title"), synopsis: data.get("synopsis"),
    season: Number(data.get("season")) || null, episode: Number(data.get("episode")) || null,
  };
}

export function NewStory({ id, ...numbers }: { id: string; season: number; episode: number; isSeries: boolean }) {
  const c = useTranslations("creative");
  return <EditForm path={`/api/v1/universes/${id}/stories`} body={storyFields} label={c("createStory")}>
    <h2 className={css.row}><Icon name="plus" />{c("createStory")}</h2>
    <Field title={c("title")} name="title" required max={120} />
    <Field title={c("synopsis")} name="synopsis" multiline max={2000} />
    <Numbering {...numbers} />
  </EditForm>;
}
