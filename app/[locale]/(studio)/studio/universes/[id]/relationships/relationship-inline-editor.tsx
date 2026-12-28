"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import {
  relationshipCategories,
  relationshipDirections,
  relationshipStatuses,
  type RelationshipCategory,
  type RelationshipDirection,
  type RelationshipItem,
  type RelationshipStatus,
} from "@/modules/story/relationship-contracts";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { requestError } from "../../../studio-actions";
import { CardField } from "../studio-cards";
import prodCss from "../production.module.css";
import cardCss from "../studio-cards.module.css";

const builtinCatSet = new Set<string>(relationshipCategories);

export function RelationshipInlineEditor({
  universeId,
  creativeConfig,
  edge,
  onCancel,
  onSaved,
}: {
  universeId: string;
  creativeConfig?: NormalizedCreativeConfig;
  edge: RelationshipItem;
  onCancel: () => void;
  onSaved: (updated: RelationshipItem) => void;
}) {
  const t = useTranslations("relationships");
  const catOptions = [
    ...relationshipCategories.map((value) => ({ value, label: t(`categories.${value}`) })),
    ...(creativeConfig?.relationshipCategories ?? [])
      .filter((item) => !builtinCatSet.has(item.slug))
      .map((item) => ({ value: item.slug, label: item.label })),
  ];
  const isKnownCat = catOptions.some((o) => o.value === edge.category);
  const [label, setLabel] = useState(edge.label);
  const [reverseLabel, setReverseLabel] = useState(edge.reverseLabel);
  const [category, setCategory] = useState<RelationshipCategory>(isKnownCat ? edge.category : "__custom__");
  const [customCategory, setCustomCategory] = useState(isKnownCat ? "" : edge.category);
  const [direction, setDirection] = useState<RelationshipDirection>(edge.direction);
  const [status, setStatus] = useState<RelationshipStatus>(edge.status);
  const [strength, setStrength] = useState<number>(edge.strength);
  const [description, setDescription] = useState(edge.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const cleanLabel = label.trim();
    if (!cleanLabel) {
      setError(t("validationError"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/v1/universes/${universeId}/relationships/${edge.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: edge.revision,
          sourceCharacterId: edge.sourceCharacterId,
          targetCharacterId: edge.targetCharacterId,
          label: cleanLabel,
          reverseLabel: reverseLabel.trim(),
          category: category === "__custom__" ? (customCategory.trim() || "other") : category,
          direction,
          status,
          strength,
          description: description.trim(),
          storyLinks: edge.storyLinks,
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        setError(res.status === 409 ? t("conflictError") : code ? t("saveFailed") : t("saveFailed"));
        return;
      }
      const json = (await res.json()) as { data: RelationshipItem };
      onSaved(json.data);
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={cardCss.panelStack} onSubmit={handleSubmit}>
      <CardField
        title={t("label")}
        value={label}
        controlled
        onChange={setLabel}
        max={80}
        required
        placeholder={t("labelPlaceholder")}
        disabled={busy}
      />

      <CardField
        title={t("reverseLabel")}
        value={reverseLabel}
        controlled
        onChange={setReverseLabel}
        max={80}
        placeholder={t("reverseLabelPlaceholder")}
        disabled={busy}
      />

      <CardField
        title={t("category")}
        value={category}
        controlled
        onChange={(next) => setCategory(next || "other")}
        options={[...catOptions, { value: "__custom__", label: t("customCategoryOption") }]}
        required
        disabled={busy}
      />
      {category === "__custom__" && (
        <CardField
          title={t("customCategoryOption")}
          value={customCategory}
          controlled
          onChange={setCustomCategory}
          max={48}
          required
          disabled={busy}
          placeholder={t("customCategoryPlaceholder")}
        />
      )}

      <div className={cardCss.metaGrid}>
        <CardField
          title={t("status")}
          value={status}
          controlled
          onChange={(next) => setStatus(relationshipStatuses.find((item) => item === next) ?? "active")}
          options={relationshipStatuses.map((value) => ({ value, label: t(`statuses.${value}`) }))}
          required
          disabled={busy}
        />
        <CardField
          title={t("direction")}
          value={direction}
          controlled
          onChange={(next) => setDirection(relationshipDirections.find((item) => item === next) ?? "mutual")}
          options={relationshipDirections.map((value) => ({ value, label: t(`directions.${value}`) }))}
          required
          disabled={busy}
        />
      </div>

      <CardField
        title={t("strength")}
        value={String(strength)}
        controlled
        onChange={(next) => setStrength(Math.min(5, Math.max(1, Number(next) || 3)))}
        options={([1, 2, 3, 4, 5] as const).map((lvl) => ({
          value: String(lvl),
          label: `${lvl} · ${t(`strengthLevels.${lvl}`)}`,
        }))}
        required
        disabled={busy}
      />

      <CardField
        title={t("description")}
        value={description}
        controlled
        onChange={setDescription}
        multiline
        rows={3}
        max={6000}
        placeholder={t("descriptionPlaceholder")}
        disabled={busy}
      />

      {error && <p className={prodCss.bad} role="alert">{error}</p>}

      <div className={cardCss.footerActions}>
        <button type="button" className={prodCss.btn} onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </button>
        <button type="submit" className={prodCss.primary} disabled={busy}>
          <Icon name="save" size={14} />
          {t("save")}
        </button>
      </div>
    </form>
  );
}
