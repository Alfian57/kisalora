"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import type { Option } from "../creative-ui";
import type { Person } from "../reference-data";
import { CharacterOverviewTab } from "./character-tab-panels";
import { ProfileEditor, type Slot } from "./profile-editor";
import prodCss from "../production.module.css";
import css from "./character-tabs.module.css";

export function CharacterProfileTab({
  universeId,
  person,
  editable,
  editing,
  images,
  stories,
  slots,
  onEditingChange,
  onSaved,
}: {
  universeId: string;
  person: Person;
  editable: boolean;
  editing: boolean;
  images: Option[];
  stories: Option[];
  slots: Slot[];
  onEditingChange: (next: boolean) => void;
  onSaved: (charId?: string, versionId?: string) => void;
}) {
  const t = useTranslations("production");

  if (editing && editable) {
    return (
      <div className={css.panelStack}>
        <ProfileEditor
          key={`${person.versionId}-${person.revision}`}
          id={universeId}
          person={person}
          images={images}
          stories={stories}
          slots={slots}
          centerMode
          onCancel={() => onEditingChange(false)}
          done={(charId, versionId) => {
            onEditingChange(false);
            onSaved(charId, versionId);
          }}
        />
      </div>
    );
  }

  return (
    <div className={css.panelStack}>
      <CharacterOverviewTab
        person={person}
        images={images}
        emptyAction={editable ? (
          <button type="button" className={prodCss.primary} onClick={() => onEditingChange(true)}>
            <Icon name="edit" size={14} />
            {t("profileEdit")}
          </button>
        ) : undefined}
      />
    </div>
  );
}
