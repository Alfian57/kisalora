"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import dialogStyles from "@/app/dialog.module.css";
import ui from "@/app/workspace.module.css";
import { templateCategories, type TemplateCategory, type TemplateSummary } from "@/modules/universe/template-contracts";
import { requestError } from "../../(studio)/studio/studio-actions";
import adminStyles from "./admin.module.css";

export type AdminSourceUniverse = {
  id: string;
  name: string;
  genre: string;
  ownerName: string;
  ownerEmail: string;
};

type StarterChar = { name: string; identity: string; role: string; archetype: string };
type StarterLoc = { name: string; description: string };
type StarterStory = { title: string; synopsis: string };

export function AdminCreateTemplateDialog({ sourceUniverses, onClose, onCreated }: {
  sourceUniverses: AdminSourceUniverse[];
  onClose: () => void;
  onCreated: (created: TemplateSummary) => void;
}) {
  const t = useTranslations("templates");
  const [source, setSource] = useState<"universe" | "custom">(sourceUniverses.length ? "universe" : "custom");
  const [universeId, setUniverseId] = useState(sourceUniverses[0]?.id ?? "");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [genre, setGenre] = useState("");
  const [language, setLanguage] = useState("id");
  const [category, setCategory] = useState<TemplateCategory>("general");
  const [includeMedia, setIncludeMedia] = useState(true);
  const [published, setPublished] = useState(true);
  const [characters, setCharacters] = useState<StarterChar[]>([]);
  const [locations, setLocations] = useState<StarterLoc[]>([]);
  const [stories, setStories] = useState<StarterStory[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!name.trim() || (source === "universe" && !universeId)) {
      setError(t("validationError"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = source === "universe"
        ? {
            source: "universe" as const,
            universeId,
            name: name.trim(),
            description: description.trim(),
            genre: genre.trim(),
            category,
            includeMedia,
            published,
          }
        : {
            source: "custom" as const,
            name: name.trim(),
            description: description.trim(),
            genre: genre.trim(),
            projectLanguage: language.trim() || "en",
            category,
            published,
            characters: characters.filter((c) => c.name.trim() && c.identity.trim()),
            locations: locations.filter((l) => l.name.trim() && l.description.trim()),
            stories: stories.filter((s) => s.title.trim()),
          };

      const response = await fetch("/api/v1/admin/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(code === "VALIDATION_ERROR" ? t("validationError") : t("failed"));
        return;
      }
      const json = (await response.json()) as { data: TemplateSummary };
      onCreated(json.data);
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudioActionDialog open size="xl" busy={busy} title={t("adminCreate")} onClose={onClose}>
      <form className={`${ui.form} ${adminStyles.dialogForm}`} onSubmit={submit}>
        <div className={dialogStyles.cols3}>
          <label>
            <FieldCaption required>{t("adminSource")}</FieldCaption>
            <select value={source} onChange={(e) => setSource(e.target.value as "universe" | "custom")} disabled={busy}>
              <option value="universe" disabled={!sourceUniverses.length}>{t("sourceUniverse")}</option>
              <option value="custom">{t("sourceCustom")}</option>
            </select>
          </label>

          {source === "universe" ? (
            <label>
              <FieldCaption required>{t("pickUniverse")}</FieldCaption>
              {sourceUniverses.length ? (
                <select required value={universeId} onChange={(e) => setUniverseId(e.target.value)} disabled={busy}>
                  {sourceUniverses.map((u) => (
                    <option key={u.id} value={u.id}>{u.name} ({u.ownerEmail})</option>
                  ))}
                </select>
              ) : (
                <span className={adminStyles.muted}>{t("noUniverses")}</span>
              )}
            </label>
          ) : (
            <label>
              <FieldCaption required>{t("language")}</FieldCaption>
              <select
                required
                value={language === "en" || language === "id" ? language : "en"}
                onChange={(e) => setLanguage(e.target.value)}
                disabled={busy}
              >
                <option value="en">English (en)</option>
                <option value="id">Bahasa Indonesia (id)</option>
              </select>
            </label>
          )}

          <label>
            <FieldCaption required>{t("category")}</FieldCaption>
            <select value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory)} disabled={busy}>
              {templateCategories.map((cat) => (
                <option key={cat} value={cat}>{t(`categories.${cat}`)}</option>
              ))}
            </select>
          </label>
        </div>

        <div className={dialogStyles.cols2}>
          <label>
            <FieldCaption required>{t("name")}</FieldCaption>
            <input
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("namePlaceholder")}
              disabled={busy}
            />
          </label>
          <label>
            <FieldCaption>{t("genre")}</FieldCaption>
            <input
              maxLength={80}
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              placeholder={t("genrePlaceholder")}
              disabled={busy}
            />
          </label>
        </div>

        <label>
          <FieldCaption>{t("description")}</FieldCaption>
          <textarea
            rows={2}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("descriptionPlaceholder")}
            disabled={busy}
          />
        </label>

        {source === "custom" && (
          <div className={dialogStyles.cols3}>
            <div className={adminStyles.starterGroup}>
              <div className={adminStyles.starterGroupHead}>
                <strong>{t("starterCharacters")}</strong>
                {characters.length < 10 && (
                  <button
                    type="button"
                    className={ui.secondary}
                    disabled={busy}
                    onClick={() => setCharacters([...characters, { name: "", identity: "", role: "", archetype: "" }])}
                  >
                    <Icon name="plus" size={14} />{t("addCharacter")}
                  </button>
                )}
              </div>
              {characters.map((ch, idx) => (
                <div key={idx} className={adminStyles.starterRow}>
                  <input
                    placeholder={t("charName")}
                    value={ch.name}
                    disabled={busy}
                    onChange={(e) => setCharacters(characters.map((row, i) => i === idx ? { ...row, name: e.target.value } : row))}
                  />
                  <input
                    placeholder={t("charIdentity")}
                    value={ch.identity}
                    disabled={busy}
                    onChange={(e) => setCharacters(characters.map((row, i) => i === idx ? { ...row, identity: e.target.value } : row))}
                  />
                  <Tooltip content={t("delete")} side="top">
                    <button
                      type="button"
                      className={adminStyles.iconActionBtn}
                      disabled={busy}
                      onClick={() => setCharacters(characters.filter((_, i) => i !== idx))}
                      aria-label={t("delete")}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </Tooltip>
                </div>
              ))}
            </div>

            <div className={adminStyles.starterGroup}>
              <div className={adminStyles.starterGroupHead}>
                <strong>{t("starterLocations")}</strong>
                {locations.length < 10 && (
                  <button
                    type="button"
                    className={ui.secondary}
                    disabled={busy}
                    onClick={() => setLocations([...locations, { name: "", description: "" }])}
                  >
                    <Icon name="plus" size={14} />{t("addLocation")}
                  </button>
                )}
              </div>
              {locations.map((loc, idx) => (
                <div key={idx} className={adminStyles.starterRow}>
                  <input
                    placeholder={t("locName")}
                    value={loc.name}
                    disabled={busy}
                    onChange={(e) => setLocations(locations.map((row, i) => i === idx ? { ...row, name: e.target.value } : row))}
                  />
                  <input
                    placeholder={t("locDescription")}
                    value={loc.description}
                    disabled={busy}
                    onChange={(e) => setLocations(locations.map((row, i) => i === idx ? { ...row, description: e.target.value } : row))}
                  />
                  <Tooltip content={t("delete")} side="top">
                    <button
                      type="button"
                      className={adminStyles.iconActionBtn}
                      disabled={busy}
                      onClick={() => setLocations(locations.filter((_, i) => i !== idx))}
                      aria-label={t("delete")}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </Tooltip>
                </div>
              ))}
            </div>

            <div className={adminStyles.starterGroup}>
              <div className={adminStyles.starterGroupHead}>
                <strong>{t("starterStories")}</strong>
                {stories.length < 5 && (
                  <button
                    type="button"
                    className={ui.secondary}
                    disabled={busy}
                    onClick={() => setStories([...stories, { title: "", synopsis: "" }])}
                  >
                    <Icon name="plus" size={14} />{t("addStory")}
                  </button>
                )}
              </div>
              {stories.map((st, idx) => (
                <div key={idx} className={adminStyles.starterRow}>
                  <input
                    placeholder={t("storyTitle")}
                    value={st.title}
                    disabled={busy}
                    onChange={(e) => setStories(stories.map((row, i) => i === idx ? { ...row, title: e.target.value } : row))}
                  />
                  <input
                    placeholder={t("storySynopsis")}
                    value={st.synopsis}
                    disabled={busy}
                    onChange={(e) => setStories(stories.map((row, i) => i === idx ? { ...row, synopsis: e.target.value } : row))}
                  />
                  <Tooltip content={t("delete")} side="top">
                    <button
                      type="button"
                      className={adminStyles.iconActionBtn}
                      disabled={busy}
                      onClick={() => setStories(stories.filter((_, i) => i !== idx))}
                      aria-label={t("delete")}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </Tooltip>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className={dialogStyles.cols2}>
          {source === "universe" && (
            <label className={dialogStyles.check}>
              <input type="checkbox" checked={includeMedia} onChange={(e) => setIncludeMedia(e.target.checked)} disabled={busy} />
              <span>{t("includeMedia")}</span>
            </label>
          )}
          <label className={dialogStyles.check}>
            <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} disabled={busy} />
            <span>{t("publishImmediately")}</span>
          </label>
        </div>

        {error && <p className={dialogStyles.error} role="alert">{error}</p>}

        <div className={dialogStyles.actions}>
          <button type="button" className={ui.secondary} onClick={onClose} disabled={busy}>{t("cancel")}</button>
          <button type="submit" className={ui.primary} disabled={busy}>
            <Icon name="plus" size={15} />{t("save")}
          </button>
        </div>
      </form>
    </StudioActionDialog>
  );
}
