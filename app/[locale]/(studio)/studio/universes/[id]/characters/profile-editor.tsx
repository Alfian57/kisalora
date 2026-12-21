import { useTranslations } from "next-intl";
import { profileFields } from "@/modules/story/production";
import { EditForm, Field, Rows, read, values, type Option } from "../creative-ui";
import type { Person } from "../reference-data";
import css from "../production.module.css";

export type Slot = Person["slots"][number]["slot"];

export function ProfileEditor({ id, person, images, people, stories, slots, done }: {
  id: string; person?: Person; images: Option[]; people: Option[]; stories: Option[];
  slots: Slot[]; done: (id?: string, version?: string) => void;
}) {
  const c = useTranslations("creative");
  const t = useTranslations("production");
  const kit = useTranslations("characterKit");
  const voice = useTranslations("dialogue");
  const p = person?.profile ?? {};
  function fields(...names: (typeof profileFields[number])[]) {
    return names.map((field) => <Field key={field} title={t(field)} name={field} value={p[field]} />);
  }
  function payload(data: FormData) {
    return {
      ...(person ? { revision: person.revision } : { name: read(data, "name") }),
      identity: read(data, "identity"), appearance: read(data, "appearance"), imageId: data.get("imageId") || null,
      slots: Object.fromEntries(slots.flatMap((slot) => data.get(slot) ? [[slot, data.get(slot)]] : [])),
      profile: {
        ...Object.fromEntries(profileFields.map((key) => [key, read(data, key)])),
        biography: read(data, "biography"),
        voiceProfileCode: read(data, "voiceProfileCode") || "default",
        voiceProfileVersion: Number(data.get("voiceProfileVersion")) || 1,
        relationships: values(data, "relation", ["characterId", "storyId", "relation", "notes"]),
        states: values(data, "state", ["storyId", "knowledge", "emotion", "condition", "outfit"]),
        gallery: values(data, "look", ["kind", "imageId", "name", "notes"]),
      },
    };
  }
  return <EditForm path={person ? `/api/v1/character-versions/${person.versionId}` : `/api/v1/universes/${id}/characters`}
    method={person ? "PATCH" : "POST"} body={payload} label={!person ? c("createCharacter") : undefined}
    done={(saved) => done(saved.id ?? person?.id, saved.versionId)}>
    {!person && <Field title={c("name")} name="name" required max={120} />}
    <Field title={c("identity")} name="identity" value={person?.identity} multiline max={2000} required />
    <div className={css.pair}>{fields("role", "age", "species", "origin")}</div>
    <Field title={t("backstory")} name="biography" value={p.biography} multiline max={4000} />
    <Field title={c("image")} name="imageId" value={person?.imageId} options={images} />
    <details className={css.separate}><summary>{t("appearance")}</summary><div className={css.tight}>
      <Field title={c("appearance")} name="appearance" value={person?.appearance} multiline max={2000} />
      {fields("build", "face", "hair", "marks", "outfit", "accessories", "constraints")}
    </div></details>
    <details className={css.separate}><summary>{t("psychology")}</summary>
      <div className={css.tight}>{fields("personality", "charisma", "motivation", "goals", "fears", "principles", "habits")}</div>
    </details>
    <details className={css.separate}><summary>{t("gallery")}</summary><div className={css.stack}>
      <div className={css.pair}>{slots.map((slot) => <Field key={slot} title={kit(slot)} name={slot}
        value={person?.slots.find((ref) => ref.slot === slot)?.assetId} options={images} />)}</div>
      <Rows name="look" items={p.gallery ?? []} max={48} add={t("addLook")}>{(look, k) => <>
        <Field name={k+"kind"} title={t("kind")} value={look?.kind ?? "wardrobe"} required
          options={(["wardrobe", "expression", "pose"] as const).map((value) => ({ value, label: t(value) }))} />
        <Field name={k+"name"} title={c("name")} value={look?.name} required max={120} />
        <Field name={k+"imageId"} title={c("image")} value={look?.imageId} options={images} />
        <Field name={k+"notes"} title={t("notes")} value={look?.notes} />
      </>}</Rows>
    </div></details>
    <details className={css.separate}><summary>{t("relationships")}</summary>
      {people.length ? <Rows name="relation" items={p.relationships ?? []} max={100} add={t("addRelation")}>{(edge, k) => <>
        <Field name={k+"characterId"} title={t("character")} value={edge?.characterId} options={people} required />
        <Field name={k+"storyId"} title={t("story")} value={edge?.storyId} options={stories} />
        <Field name={k+"relation"} title={t("relation")} value={edge?.relation} max={120} required />
        <Field name={k+"notes"} title={t("notes")} value={edge?.notes} />
      </>}</Rows> : <p className={css.muted}>{t("selectPerson")}</p>}
    </details>
    <details className={css.separate}><summary>{t("states")}</summary>
      {stories.length ? <Rows name="state" items={p.states ?? []} max={100} add={t("addState")}>{(state, k) => <>
        <Field name={k+"storyId"} title={t("story")} value={state?.storyId} options={stories} required />
        {(["knowledge", "emotion", "condition", "outfit"] as const).map((key) =>
          <Field key={key} name={k+key} title={t(key)} value={state?.[key]} />)}
      </>}</Rows> : <p className={css.muted}>{t("noStory")}</p>}
    </details>
    <details className={css.separate}><summary>{t("voice")}</summary><div className={css.tight}>
      {fields("speech", "voiceDirection")}
      <Field title={voice("voiceProfile")} name="voiceProfileCode" pattern="[A-Za-z0-9._\-]+" max={80} value={p.voiceProfileCode ?? "default"} />
      <Field title={voice("voiceVersion")} name="voiceProfileVersion" value={p.voiceProfileVersion ?? 1} number={1} max={9999} />
      <p className={css.muted}>{t("voiceHelp")}</p>
    </div></details>
  </EditForm>;
}
