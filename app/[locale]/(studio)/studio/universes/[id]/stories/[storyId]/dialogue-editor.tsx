"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { ConfirmationButton } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import dialogStyles from "@/app/dialog.module.css";
import styles from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { GenerateImage, type GeneratorOptions } from "../../assets/generate-image";
import { Field, mediaPath, type Option } from "../../creative-ui";
import css from "../../production.module.css";
import cardCss from "../../studio-cards.module.css";

type DialogueLine = {
  id: string; audioId: string | null; shotId: string; speaker: string; text: string; spokenLanguage: string;
  voiceProfileCode: string; voiceProfileVersion: number; startMs: number; endMs: number; revision: number;
};

type Voice = { name: string; code: string; version: number };
type Extras = { audio: Option[]; cast: Voice[]; generator?: GeneratorOptions };

function DialogueLineForm({
  audio, cast, line, storyId, shotId, shotDurationMs, storyLanguage, copy, onDone, onCancel,
}: {
  line?: DialogueLine; storyId: string; shotId: string; shotDurationMs: number; storyLanguage: string;
  copy: Record<string, string>; onDone: () => void; onCancel: () => void;
} & Extras) {
  const t = useTranslations("production");
  const d = useTranslations("dialogs");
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
        onDone();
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
      onDone();
      router.refresh();
    } catch {
      return copy.failed;
    }
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <fieldset className={styles.form} disabled={busy}>
        {cast.length > 0 && (
          <label>
            <FieldCaption>{t("useVoice")}</FieldCaption>
            <select value={profile} onChange={(e) => setProfile(e.target.value)}>
              <option value="">{t("manual")}</option>
              {cast.map((row, i) => <option key={i} value={row.name}>{row.name}</option>)}
            </select>
          </label>
        )}
        <label key={`speaker-${profile}`}>
          <FieldCaption required>{copy.speaker}</FieldCaption>
          <input
            defaultValue={voice?.name ?? line?.speaker ?? ""}
            maxLength={120}
            name="speaker"
            placeholder={copy.fieldPlaceholder.replace("{field}", copy.speaker.toLocaleLowerCase())}
            required
          />
        </label>
        <label>
          <FieldCaption required>{copy.text}</FieldCaption>
          <textarea
            defaultValue={line?.text ?? ""}
            maxLength={2000}
            name="text"
            placeholder={copy.fieldPlaceholder.replace("{field}", copy.text.toLocaleLowerCase())}
            required
          />
        </label>
        <Field name="audioId" title={t("voiceTake")} value={line?.audioId} options={audio} />
        <div className={css.pair}>
          <label>
            <FieldCaption required>{copy.language}</FieldCaption>
            <input
              defaultValue={line?.spokenLanguage ?? storyLanguage}
              maxLength={35}
              name="language"
              placeholder={copy.fieldPlaceholder.replace("{field}", copy.language.toLocaleLowerCase())}
              required
            />
          </label>
          <label key={`code-${profile}`}>
            <FieldCaption required>{copy.voiceProfile}</FieldCaption>
            <input
              defaultValue={voice?.code ?? line?.voiceProfileCode ?? "default"}
              maxLength={80}
              name="voiceProfileCode"
              pattern="[A-Za-z0-9._\-]+"
              placeholder="default"
              required
            />
          </label>
          <label key={`version-${profile}`}>
            <FieldCaption required>{copy.voiceVersion}</FieldCaption>
            <input
              defaultValue={voice?.version ?? line?.voiceProfileVersion ?? 1}
              min={1}
              name="voiceProfileVersion"
              placeholder="1"
              type="number"
              required
            />
          </label>
          <label>
            <FieldCaption required>{copy.startMs}</FieldCaption>
            <input
              defaultValue={line?.startMs ?? 0}
              min={0}
              max={1_800_000}
              name="startMs"
              placeholder="0"
              type="number"
              required
            />
          </label>
          <label>
            <FieldCaption required>{copy.endMs}</FieldCaption>
            <input
              defaultValue={line?.endMs ?? shotDurationMs}
              min={1}
              max={shotDurationMs}
              name="endMs"
              placeholder="1000"
              type="number"
              required
            />
          </label>
        </div>
        <div className={dialogStyles.actions}>
          {line && (
            <ConfirmationButton
              className={styles.secondary}
              destructive
              disabled={busy}
              label={copy.delete}
              message={copy.confirmDelete}
              subject={line.speaker}
              onConfirm={remove}
            />
          )}
          <button type="button" className={styles.secondary} disabled={busy} onClick={onCancel}>
            {d("cancel")}
          </button>
          <button className={styles.primary} type="submit">
            {busy ? copy.working : line ? copy.save : copy.add}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function DialogueEditor({
  initialOpen, audio, cast, generator, lines, storyId, shotId, shotTitle, shotDurationMs, storyLanguage, copy,
}: {
  initialOpen: boolean; lines: DialogueLine[]; storyId: string; shotId: string; shotTitle: string;
  shotDurationMs: number; storyLanguage: string; copy: Record<string, string>;
} & Extras) {
  const t = useTranslations("production");
  const [addOpen, setAddOpen] = useState(false);
  const [editingLine, setEditingLine] = useState<DialogueLine | null>(null);
  const [generatingLine, setGeneratingLine] = useState<DialogueLine | null>(null);

  return (
    <section className={cardCss.card} data-active={initialOpen || undefined}>
      <div className={cardCss.cardHead}>
        <span className={cardCss.cardTitleLabel}>
          <Icon name="mic" size={14} />
          {`${copy.title} · ${lines.length}`}
        </span>
        <button type="button" className={css.btn} onClick={() => setAddOpen(true)}>
          <Icon name="plus" size={14} />
          {copy.addLine}
        </button>
      </div>

      {lines.length > 0 ? (
        <div className={css.tight}>
          {lines.map((line) => (
            <article className={cardCss.traitBox} key={line.id}>
              <div className={cardCss.cardHead}>
                <small>{`${line.speaker} · ${line.startMs}–${line.endMs} ms · ${line.spokenLanguage}`}</small>
                <div className={css.row}>
                  {generator && (
                    <Tooltip content={t("voiceGenerate")}>
                      <button
                        type="button"
                        className={cardCss.iconEditBtn}
                        aria-label={t("voiceGenerate")}
                        onClick={() => setGeneratingLine(line)}
                      >
                        <Icon name="sparkles" size={14} />
                      </button>
                    </Tooltip>
                  )}
                  <Tooltip content={copy.editLine}>
                    <button
                      type="button"
                      className={cardCss.iconEditBtn}
                      aria-label={copy.editLine}
                      onClick={() => setEditingLine(line)}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                  </Tooltip>
                </div>
              </div>
              <p>{line.text}</p>
              {line.audioId && <audio controls preload="none" src={mediaPath(line.audioId)} />}
            </article>
          ))}
        </div>
      ) : (
        <StudioHubEmpty embedded headingLevel={3} icon="mic" title={copy.title} description={copy.empty} />
      )}

      <p className={css.muted}>{`${t("timing")} · ${shotTitle}`}</p>

      <StudioActionDialog open={addOpen} wide title={copy.addLine} onClose={() => setAddOpen(false)}>
        {addOpen && (
          <DialogueLineForm
            audio={audio}
            cast={cast}
            copy={copy}
            shotDurationMs={shotDurationMs}
            shotId={shotId}
            storyId={storyId}
            storyLanguage={storyLanguage}
            onDone={() => setAddOpen(false)}
            onCancel={() => setAddOpen(false)}
          />
        )}
      </StudioActionDialog>

      <StudioActionDialog
        open={Boolean(editingLine)}
        wide
        title={copy.editLine}
        onClose={() => setEditingLine(null)}
      >
        {editingLine && (
          <DialogueLineForm
            key={`${editingLine.id}-${editingLine.revision}`}
            audio={audio}
            cast={cast}
            copy={copy}
            line={editingLine}
            shotDurationMs={shotDurationMs}
            shotId={shotId}
            storyId={storyId}
            storyLanguage={storyLanguage}
            onDone={() => setEditingLine(null)}
            onCancel={() => setEditingLine(null)}
          />
        )}
      </StudioActionDialog>

      {generator && (
        <StudioActionDialog
          open={Boolean(generatingLine)}
          wide
          title={t("voiceGenerate")}
          onClose={() => setGeneratingLine(null)}
        >
          {generatingLine && (
            <GenerateImage
              key={`${generatingLine.id}-${generatingLine.revision}`}
              {...generator}
              line={generatingLine}
            />
          )}
        </StudioActionDialog>
      )}
    </section>
  );
}
