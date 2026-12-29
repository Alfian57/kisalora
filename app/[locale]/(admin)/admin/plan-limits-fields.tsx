"use client";

import { useLocale } from "next-intl";
import { useRef, useState, type ChangeEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { ModelBrandLogo } from "@/app/model-select-dropdown";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import workspace from "@/app/workspace.module.css";
import { modelKinds, modelRegistry } from "@/modules/generation/model-registry";
import type { PlanLimits } from "@/modules/plans/catalog";
import type messages from "@/messages/en.json";
import { formatAdminQuantity, formatAdminStorage, type AdminUnit } from "./admin-format";
import { AdminNumberInput } from "./admin-ui";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;

const groups = [
  { title: "planProjectsGroup", fields: ["universes", "characters", "locations", "stories", "scenes", "shots", "versions"] },
  { title: "planQuotaGroup", fields: ["credits", "creditPeriod", "monthlyLlmCalls", "storageBytes", "jobs", "renders", "maxRenderSeconds", "maxRenderHeight"] },
  { title: "planAiGroup", fields: [
    "aiImageGeneration", "aiCharacterStudio", "aiWorldStudio", "aiSceneGenerator",
    "standardVideo", "aiVoiceGeneration", "aiAutoCaption", "individualShotRegeneration", "premiumGeneration",
  ] },
  { title: "planProductionGroup", fields: ["fullReferenceKit", "advancedContinuity", "sequencer", "renderWatermark", "priorityQueue"] },
] as const satisfies ReadonlyArray<{ title: keyof Copy; fields: readonly (keyof PlanLimits)[] }>;

const displayUnits: Partial<Record<keyof PlanLimits, AdminUnit>> = {
  universes: "universes", characters: "characters", locations: "locations", stories: "stories",
  scenes: "scenes", shots: "shots", versions: "versions", credits: "credits",
  jobs: "jobs", renders: "renders", maxRenderSeconds: "seconds",
};

function fieldTitle(field: keyof PlanLimits, copy: Copy) {
  if (field === "storageBytes") return copy.planStorageLabel;
  if (field === "maxRenderSeconds") return copy.planRenderDurationLabel;
  return copy.planLimits[field as keyof typeof copy.planLimits] ?? field;
}

export function PlanLimitsFields({ limits, onChange, copy }: {
  limits: PlanLimits;
  onChange: (limits: PlanLimits) => void;
  copy: Copy;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const selectedModels = new Set(limits.allowedModelCodes ?? []);

  function toggleModel(code: string, checked: boolean) {
    const next = new Set(limits.allowedModelCodes ?? []);
    if (checked) next.add(code);
    else next.delete(code);
    onChange({ ...limits, allowedModelCodes: [...next] });
  }

  return (
    <div className={styles.planLimitsStack}>
      <div className={styles.planColumns}>
        {groups.map(({ title, fields }) => (
          <fieldset key={title} className={styles.limitsEditor}>
            <legend>{copy[title]}</legend>
            <div className={styles.limitFields}>
              {fields.map((field) => (
                <LimitField key={field} field={field} limits={limits} onChange={onChange} copy={copy} isId={isId} />
              ))}
            </div>
          </fieldset>
        ))}
      </div>

      <fieldset className={styles.limitsEditor}>
        <legend>{isId ? "Model AI yang Diizinkan per Paket" : "Allowed AI Models per Plan"}</legend>
        <div className={styles.allowedModelsGroups}>
          {modelKinds.map((kind) => {
            const items = modelRegistry.filter((m) => m.kind === kind);
            return (
              <div key={kind} className={styles.allowedModelKind}>
                <strong className={styles.allowedModelKindTitle}>{kind}</strong>
                <div className={styles.allowedModelGrid}>
                  {items.map((model) => (
                    <label key={model.code} className={`${styles.checkbox} ${styles.allowedModelCheck}`}>
                      <input
                        type="checkbox"
                        checked={selectedModels.has(model.code)}
                        onChange={(e) => toggleModel(model.code, e.target.checked)}
                      />
                      <ModelBrandLogo code={model.code} endpoint={model.endpoint} displayName={model.displayName} size={14} />
                      <span>{model.displayName} ({model.credits} cr)</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}

function LimitField({ field, limits, onChange, copy: admin, isId }: {
  field: keyof PlanLimits;
  limits: PlanLimits;
  onChange: (limits: PlanLimits) => void;
  copy: Copy;
  isId: boolean;
}) {
  const copy = admin.planLimits;
  if (field === "maxRenderHeight") {
    return (
      <label>
        <FieldCaption required>{copy.maxRenderHeight}</FieldCaption>
        <select
          onChange={(event) => {
            const value = Number(event.target.value);
            onChange({ ...limits, maxRenderHeight: value === 720 ? 720 : value === 1080 ? 1080 : 0 });
          }}
          value={limits.maxRenderHeight}
        >
          <option value={0}>{copy.renderDisabled}</option>
          <option value={720}>{copy.render720}</option>
          <option value={1080}>{copy.render1080}</option>
        </select>
      </label>
    );
  }

  if (field === "creditPeriod") {
    return (
      <label>
        <FieldCaption required>{copy.creditPeriod}</FieldCaption>
        <select
          onChange={(event) => onChange({ ...limits, creditPeriod: event.target.value === "once" ? "once" : "month" })}
          value={limits.creditPeriod}
        >
          <option value="once">{copy.once}</option>
          <option value="month">{copy.month}</option>
        </select>
      </label>
    );
  }

  const value = limits[field];
  if (typeof value === "boolean") {
    return (
      <label className={styles.checkbox}>
        <input checked={value} onChange={(event) => onChange({ ...limits, [field]: event.target.checked })} type="checkbox" />
        {copy[field as keyof typeof copy] ?? field}
      </label>
    );
  }

  if (field === "renders" || field === "maxRenderSeconds") {
    const isUnlimited = value === null;
    const max = field === "maxRenderSeconds" ? 14_400 : 1_000_000;
    return (
      <label>
        <FieldCaption>{fieldTitle(field, admin)}</FieldCaption>
        <input
          type="number"
          min={0}
          max={max}
          placeholder={isId ? "Tanpa batas" : "Unlimited"}
          value={isUnlimited ? "" : Number(value)}
          onChange={(event) => {
            const raw = event.target.value.trim();
            onChange({ ...limits, [field]: raw === "" ? null : Number(raw) });
          }}
        />
      </label>
    );
  }

  if (typeof value !== "number") return null;
  const max = field === "storageBytes" ? 1_000_000_000_000 : field === "jobs" ? 1_000 : 1_000_000;
  const unit = field === "storageBytes" ? admin.byteUnit : field === "credits" ? admin.creditUnit : undefined;
  const input = {
    max,
    min: 0,
    required: true,
    placeholder: "0",
    value,
    onChange: (event: ChangeEvent<HTMLInputElement>) => onChange({ ...limits, [field]: Number(event.target.value) }),
  };
  return (
    <label>
      <FieldCaption required>{fieldTitle(field, admin)}</FieldCaption>
      {unit ? <AdminNumberInput unit={unit} {...input} /> : <input type="number" {...input} />}
    </label>
  );
}

export function PlanLimitsSummary({ limits, copy, plan }: { limits: PlanLimits; copy: Copy; plan: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const locale = useLocale();
  const quantity = formatAdminQuantity(locale, copy.quantity);
  const bytes = formatAdminStorage(locale);
  const labels = copy.planLimits;

  function display(field: keyof PlanLimits) {
    const value = limits[field];
    if ((field === "renders" || field === "maxRenderSeconds") && value === null) {
      return locale === "id" ? "Tanpa batas" : "Unlimited";
    }
    if (field === "maxRenderHeight") return value === 720 ? labels.render720 : value === 1080 ? labels.render1080 : labels.renderDisabled;
    if (typeof value === "boolean") return value ? labels.enabled : labels.disabled;
    if (typeof value === "number") {
      if (field === "storageBytes") return bytes(value);
      const unit = displayUnits[field];
      return unit ? quantity(unit, value) : value;
    }
    if (Array.isArray(value)) return `${value.length}`;
    if (value && typeof value === "object") return `${Object.keys(value).length}`;
    return value === "month" ? labels.month : labels.once;
  }

  return (
    <>
      <button
        ref={trigger}
        className={workspace.secondary}
        aria-haspopup="dialog"
        aria-label={copy.viewPlanLimits}
        onClick={() => setOpen(true)}
        type="button"
      >
        <Icon name="list" size={14} />{locale === "id" ? "Lihat batas" : "Limits"}
      </button>
      <StudioActionDialog
        open={open}
        size="xl"
        className={styles.planDialog}
        title={labels.title}
        description={plan}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        <div className={`${styles.planColumns} ${styles.planSummary}`}>
          {groups.map(({ title, fields }) => (
            <section key={title} className={styles.limitsEditor}>
              <h3>{copy[title]}</h3>
              <dl className={styles.limitValues}>
                {fields.map((field) => (
                  <div key={field}><dt>{fieldTitle(field, copy)}</dt><dd>{display(field)}</dd></div>
                ))}
              </dl>
            </section>
          ))}
          <section className={`${styles.limitsEditor} ${styles.fullRow}`}>
            <h3>{locale === "id" ? "Model AI yang Diizinkan" : "Allowed AI Models"}</h3>
            {limits.allowedModelCodes?.length ? (
              <ul className={styles.modelChipList}>
                {limits.allowedModelCodes.map((code) => <li key={code}>{code}</li>)}
              </ul>
            ) : (
              <p className={styles.mutedBlock}>—</p>
            )}
          </section>
        </div>
      </StudioActionDialog>
    </>
  );
}
