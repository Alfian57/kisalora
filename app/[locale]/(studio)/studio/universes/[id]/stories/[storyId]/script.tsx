"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import type { Board } from "./shot-form";
import css from "../../production.module.css";

type Source = Pick<Board, "id" | "title" | "season" | "episode" | "synopsis" | "narrative" | "style" | "language" | "revision">;

export function Script({ story }: { story: Source }) {
  const t = useTranslations("production");
  const editor = useTranslations("storyEditor");
  const router = useRouter();
  const [draft, update] = useState(story.narrative);
  const [saved, commit] = useState(story.narrative);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const revision = useRef(story.revision);
  const dirty = draft !== saved;

  async function save(value: string) {
    if (busy || !dirty) return;
    setBusy(true);
    fail("");
    try {
      const { title, season, episode, style, language, synopsis } = story;
      const response = await fetch(`/api/v1/stories/${story.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, season, episode, style, language, synopsis, narrative: value, revision: revision.current }),
      });
      if (!response.ok) {
        fail(response.status === 409 ? editor("conflict") : editor("failed"));
        return;
      }
      revision.current++;
      commit(value);
      router.refresh();
    } catch {
      fail(editor("failed"));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", warn);
    const timer = busy || error ? undefined : window.setTimeout(() => void save(draft), 1400);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.clearTimeout(timer);
    };
  });
  return <div className={css.stack}>
    <p className={css.muted}>{t("scriptHint")}</p>
    <label><FieldCaption>{editor("narrative")}</FieldCaption>
      <textarea maxLength={100000} value={draft} rows={12} placeholder={t("scriptPlaceholder")} onChange={(event) => update(event.currentTarget.value)} />
    </label>
    <div className={css.row}>
      <button className={css.primary} onClick={() => void save(draft)} disabled={!dirty || busy}>
        <Icon name="save" size={16} />{t("saveScript")}
      </button>
      <output>{busy ? t("saving") : dirty ? t("unsaved") : t("saved")}</output>
      <small className={css.end}>{draft.length} / 100000</small>
    </div>
    {error && <p className={css.bad} role="alert">{error}</p>}
  </div>;
}
