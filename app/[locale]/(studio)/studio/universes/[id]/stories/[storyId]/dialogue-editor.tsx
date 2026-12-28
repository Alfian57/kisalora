"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { GenerateImage, type GeneratorOptions } from "../../assets/generate-image";
import { Field, mediaPath, type Option } from "../../creative-ui";
import css from "../../production.module.css";
import { FieldCaption } from "@/app/form-fields";
import styles from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { ConfirmationButton } from "@/app/confirmation-button";

type DialogueLine = {
  id: string; audioId: string | null; shotId: string; speaker: string; text: string; spokenLanguage: string;
  voiceProfileCode: string; voiceProfileVersion: number; startMs: number; endMs: number; revision: number;
};

type Voice = { name: string; code: string; version: number };
type Extras = { audio: Option[]; cast: Voice[]; generator?: GeneratorOptions };
function DialogueLineForm({ audio, cast, line, storyId, shotId, shotDurationMs, storyLanguage, copy }: {
  line?: DialogueLine; storyId: string; shotId: string; shotDurationMs: number; storyLanguage: string; copy: Record<string, string>;
} & Extras) {
  const t = useTranslations("production");
  const router = useRouter();
  const [profile, setProfile] = useState(() => !line && cast.length === 1 ? cast[0].name : "");
  const voice = cast.find((row) => row.name === profile);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const body = {
        ...(line ? { revision: line.revision } : {}), shotId, audioId: values.get("audioId") || null,
        speaker: values.get("speaker"), text: values.get("text"), spokenLanguage: values.get("language"),
        voiceProfileCode: values.get("voiceProfileCode"), voiceProfileVersion: Number(values.get("voiceProfileVersion")),
        startMs: Number(values.get("startMs")), endMs: Number(values.get("endMs")),
      };
      const response = await fetch(line ? `/api/v1/dialogue/${line.id}` : `/api/v1/stories/${storyId}/dialogue`, {
        method: line ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) {
        notifyError(response.status === 409 ? copy.conflict : copy.failed);
      } else {
        notifySuccess(copy.saved);
        router.refresh();
      }
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!line) return;
    try {
      const response = await fetch(`/api/v1/dialogue/${line.id}`, { method: "DELETE" });
      if (!response.ok) return copy.failed;
      router.refresh();
    } catch {
      return copy.failed;
    }
  }

  return <form className={styles.form} onSubmit={submit}>
    <fieldset className={styles.form} disabled={busy}>
      {cast.length > 0 && <label><FieldCaption>{t("useVoice")}</FieldCaption><select value={profile} onChange={(e) => setProfile(e.target.value)}>
        <option value="">{t("manual")}</option>
        {cast.map((row, i) => <option key={i} value={row.name}>{row.name}</option>)}
      </select></label>}
      <label key={"speaker"+profile}><FieldCaption required>{copy.speaker}</FieldCaption><input defaultValue={voice?.name ?? line?.speaker ?? ""} maxLength={120} name="speaker" placeholder={copy.fieldPlaceholder.replace("{field}", copy.speaker.toLocaleLowerCase())} required /></label>
      <label><FieldCaption required>{copy.text}</FieldCaption><textarea defaultValue={line?.text ?? ""} maxLength={2000} name="text" placeholder={copy.fieldPlaceholder.replace("{field}", copy.text.toLocaleLowerCase())} required /></label>
      <Field name="audioId" title={t("voiceTake")} value={line?.audioId} options={audio} />
      <div className={css.pair}>
        <label><FieldCaption required>{copy.language}</FieldCaption><input defaultValue={line?.spokenLanguage ?? storyLanguage} maxLength={35} name="language" placeholder={copy.fieldPlaceholder.replace("{field}", copy.language.toLocaleLowerCase())} required /></label>
        <label key={"code"+profile}><FieldCaption required>{copy.voiceProfile}</FieldCaption><input defaultValue={voice?.code ?? line?.voiceProfileCode ?? "default"} maxLength={80} name="voiceProfileCode" pattern="[A-Za-z0-9._\-]+" placeholder="default" required /></label>
        <label key={"version"+profile}><FieldCaption required>{copy.voiceVersion}</FieldCaption><input defaultValue={voice?.version ?? line?.voiceProfileVersion ?? 1} min={1} name="voiceProfileVersion" placeholder="1" type="number" required /></label>
        <label><FieldCaption required>{copy.startMs}</FieldCaption><input defaultValue={line?.startMs ?? 0} min={0} max={1_800_000} name="startMs" placeholder="0" type="number" required /></label>
        <label><FieldCaption required>{copy.endMs}</FieldCaption><input defaultValue={line?.endMs ?? shotDurationMs} min={1} max={shotDurationMs} name="endMs" placeholder="1000" type="number" required /></label>
      </div>
      <div className={styles.actions}>
        <button className={styles.primary} type="submit">{busy ? copy.working : line ? copy.save : copy.add}</button>
        {line && <ConfirmationButton className={styles.secondary} destructive disabled={busy} label={copy.delete}
          message={copy.confirmDelete} subject={line.speaker} onConfirm={remove} />}
      </div>
    </fieldset>
  </form>;
}

export function DialogueEditor({ initialOpen, audio, cast, generator, lines, storyId, shotId, shotTitle, shotDurationMs, storyLanguage, copy }: {
  initialOpen: boolean; lines: DialogueLine[]; storyId: string; shotId: string; shotTitle: string;
  shotDurationMs: number; storyLanguage: string; copy: Record<string, string>;
} & Extras) {
  const t = useTranslations("production");
  return <details open={initialOpen || undefined} className={styles.section}>
    <summary>{copy.title} · {lines.length}</summary>
    <div className={styles.stack}>
      {lines.map((line) => <article className={styles.panel} key={line.id}>
        <h4>{line.speaker} · {line.startMs}–{line.endMs} ms</h4>
        <p className={styles.cardText}>{line.text}</p>
        {line.audioId && <audio controls preload="none" src={mediaPath(line.audioId)} />}
        {generator && <details><summary>{t("voiceGenerate")}</summary><GenerateImage key={line.revision} {...generator} line={line} /></details>}
        <details><summary>{copy.editLine}</summary>
          <DialogueLineForm audio={audio} cast={cast} copy={copy} line={line} shotDurationMs={shotDurationMs} shotId={shotId} storyId={storyId} storyLanguage={storyLanguage} />
        </details>
      </article>)}
      <details><summary>{copy.addLine}</summary>
        <DialogueLineForm audio={audio} cast={cast} copy={copy} shotDurationMs={shotDurationMs} shotId={shotId} storyId={storyId} storyLanguage={storyLanguage} />
      </details>
      {lines.length === 0 && (
        <StudioHubEmpty embedded headingLevel={3} icon="mic" title={copy.title} description={copy.empty} />
      )}
    </div>
    <p className={styles.cardText}>{t("timing")} · {shotTitle}</p>
  </details>;
}
