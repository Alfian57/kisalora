"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import { adminRequest } from "./admin-api";
import { AdminEmpty, AdminHeading, AdminNumberInput, AdminStatus } from "./admin-ui";
import type { AdminModelVersion } from "./admin-types";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;

export function ModelSettings({ models, copy }: { models: AdminModelVersion[]; copy: Copy }) {
  const active = models.filter((model) => model.active);
  return <div className={styles.pageStack}>
    <AdminHeading icon="sliders" title={copy.modelsTitle} description={copy.modelsDescription} />
    {active.length ? <div className={styles.modelList}>
      {active.map((model) => <ModelVersion copy={copy} key={model.id} model={model} />)}
    </div> : <AdminEmpty icon="folder" title={copy.emptyModels} />}
  </div>;
}

function ModelVersion({ copy, model }: { copy: Copy; model: AdminModelVersion }) {
  const router = useRouter();
  const titleId = useId();
  const [credits, setCredits] = useState(String(model.credits));
  const [enabled, setEnabled] = useState(model.enabled);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest(`/api/v1/admin/models/${encodeURIComponent(model.code)}`, { method: "PATCH", body: JSON.stringify({
        enabled, credits: Number(credits),
      }) }, z.object({ code: z.string(), version: z.number().int() }));
      notifySuccess(copy.modelSaved);
      router.refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return <form className={`${workspace.panel} ${styles.modelCard}`} onSubmit={submit} aria-busy={busy} aria-labelledby={titleId}>
    <header className={`${styles.identification} ${styles.modelIdentity}`}>
      <span className={styles.itemIcon}><Icon name="sliders" size={18} /></span>
      <div>
        <h2 id={titleId} className={workspace.cardTitle}>{model.code}</h2>
        <p className={`${styles.muted} ${styles.itemMetadata}`}>
          <span>{copy.version} {model.version}</span>
          <AdminStatus tone={model.enabled ? "success" : "neutral"}>{model.enabled ? copy.modelOn : copy.modelOff}</AdminStatus>
        </p>
      </div>
    </header>
    <label className={styles.modelCredits}><FieldCaption required>{copy.modelBaseCredits}</FieldCaption>
      <AdminNumberInput disabled={busy} max={1000000} min={1} onChange={(event) => setCredits(event.target.value)} required
        unit={copy.creditUnit} value={credits} />
    </label>
    <label className={`${styles.checkbox} ${styles.modelAvailability}`}>
      <input checked={enabled} disabled={busy} onChange={(event) => setEnabled(event.target.checked)} type="checkbox" />{copy.modelEnabled}
    </label>
    <div className={`${styles.formActions} ${styles.modelActions}`}>
      <button className={workspace.primary} disabled={busy} type="submit">
        <Icon name="save" size={16} />{busy ? copy.working : copy.saveModel}
      </button>
    </div>
    {status && <p className={`${styles.error} ${styles.fullRow}`} role="alert">{status}</p>}
  </form>;
}
