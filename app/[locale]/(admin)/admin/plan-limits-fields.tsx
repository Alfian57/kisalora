"use client";

import { FieldCaption } from "@/app/form-fields";
import type { PlanLimits } from "@/modules/plans/catalog";
import type messages from "@/messages/en.json";
import styles from "./admin.module.css";

type Copy = typeof messages.admin.planLimits;
const numericFields = ["universes", "characters", "locations", "stories", "scenes", "shots", "storageBytes",
  "versions", "jobs", "credits", "renders", "maxRenderSeconds"] as const;
const booleanFields = ["fullReferenceKit", "advancedContinuity", "standardVideo", "premiumGeneration",
  "individualShotRegeneration", "sequencer", "priorityQueue"] as const;

export function PlanLimitsFields({ limits, onChange, copy }: {
  limits: PlanLimits;
  onChange: (limits: PlanLimits) => void;
  copy: Copy;
}) {
  function setNumber(key: typeof numericFields[number], value: string) {
    onChange({ ...limits, [key]: value === "" ? 0 : Number(value) });
  }

  function setBoolean(key: typeof booleanFields[number], value: boolean) {
    onChange({ ...limits, [key]: value });
  }

  return <fieldset className={styles.limitsEditor}>
    <legend>{copy.title}</legend>
    {numericFields.map((key) => <label key={key}>
      <FieldCaption required>{copy[key]}</FieldCaption>
      <input max={key === "storageBytes" ? 1_000_000_000_000 : key === "jobs" ? 1_000 : key === "maxRenderSeconds" ? 3_600 : 1_000_000} min={0}
        onChange={(event) => setNumber(key, event.target.value)} required type="number" value={limits[key]} />
    </label>)}
    <label>
      <FieldCaption required>{copy.maxRenderHeight}</FieldCaption>
      <select onChange={(event) => {
        const value = Number(event.target.value);
        onChange({ ...limits, maxRenderHeight: value === 720 ? 720 : value === 1080 ? 1080 : 0 });
      }} value={limits.maxRenderHeight}>
        <option value={0}>{copy.renderDisabled}</option>
        <option value={720}>{copy.render720}</option>
        <option value={1080}>{copy.render1080}</option>
      </select>
    </label>
    <label>
      <FieldCaption required>{copy.creditPeriod}</FieldCaption>
      <select onChange={(event) => onChange({ ...limits, creditPeriod: event.target.value === "once" ? "once" : "month" })}
        value={limits.creditPeriod}>
        <option value="once">{copy.once}</option>
        <option value="month">{copy.month}</option>
      </select>
    </label>
    {booleanFields.map((key) => <label className={styles.checkbox} key={key}>
      <input checked={limits[key]} onChange={(event) => setBoolean(key, event.target.checked)} type="checkbox" />
      {copy[key]}
    </label>)}
  </fieldset>;
}

export function PlanLimitsSummary({ limits, copy }: { limits: PlanLimits; copy: Copy }) {
  const values: Array<[string, string | number]> = numericFields.map((key): [string, number] => [copy[key], limits[key]]);
  values.push([copy.maxRenderHeight, limits.maxRenderHeight]);
  values.push([copy.creditPeriod, limits.creditPeriod === "month" ? copy.month : copy.once]);
  for (const key of booleanFields) values.push([copy[key], limits[key] ? copy.enabled : copy.disabled]);

  return <details className={styles.limitsSummary}>
    <summary>{copy.title}</summary>
    <dl>{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </details>;
}
