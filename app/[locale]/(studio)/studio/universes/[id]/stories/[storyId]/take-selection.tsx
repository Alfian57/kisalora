"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { useSave } from "../../creative-ui";
import type { Shot } from "./shot-form";
import css from "../../production.module.css";

export function TakeSelection({ shot, assetId, kind }: { shot: Shot; assetId: string; kind: "video" | "image" | "audio" }) {
  const t = useTranslations("production");
  const { save, busy, error } = useSave();
  const [lineId, setLineId] = useState(shot.dialogue[0]?.id);
  const line = shot.dialogue.find((row) => row.id === lineId);
  const active = kind === "audio" ? line?.audioId === assetId : assetId === (kind === "image" ? shot.production.pictureId : shot.production.videoId);
  function apply() {
    if (kind === "audio") {
      if (!line) return;
      const { shotId, speaker, text, spokenLanguage, voiceProfileCode, voiceProfileVersion, startMs, endMs, revision } = line;
      void save("/api/v1/dialogue/"+line.id, {
        shotId, speaker, text, spokenLanguage, voiceProfileCode, voiceProfileVersion, startMs, endMs, revision, audioId: assetId,
      }, "PATCH");
    } else {
      const { title, action, camera, revision, durationMs, characterVersionId } = shot;
      void save("/api/v1/shots/"+shot.id, { title, action, camera, revision, durationMs, characterVersionId,
        production: { ...shot.production, [kind === "image" ? "pictureId" : "videoId"]: assetId },
      }, "PATCH");
    }
  }
  if (kind === "audio" && !shot.dialogue.length) return null;
  return <div className={css.tight}>
    {kind === "audio" && <label><FieldCaption required>{t("voiceFor")}</FieldCaption><select required value={lineId ?? ""} onChange={(event) => setLineId(event.target.value)}>
      <option value="" disabled>{t("voiceFor")}</option>
      {shot.dialogue.map((row) => <option value={row.id} key={row.id}>{row.speaker} · {row.text.slice(0,70)}</option>)}
    </select></label>}
    <button className={css.btn} disabled={busy || active || (kind === "audio" && !line)} onClick={apply}><Icon size={15} name={active ? "check" : "plus"} />
      {active ? t("selectedTake") : t("useTake")}</button>
    {error && <p role="alert" className={css.bad}>{error}</p>}
  </div>;
}
