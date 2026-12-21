"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import type messages from "@/messages/en.json";
import { adminRequest } from "./admin-api";
import type { AdminModelVersion, AdminPlanVersion } from "./admin-types";
import type { PlanLimits } from "@/modules/plans/catalog";
import { PlanLimitsFields, PlanLimitsSummary } from "./plan-limits-fields";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";

type Copy = typeof messages.admin;
type PlanCatalog = { paymentMode: string; plans: AdminPlanVersion[] };

export function PlanCatalogControls({ catalog, copy }: { catalog: PlanCatalog; copy: Copy }) {
  const router = useRouter();
  const [code, setCode] = useState("starter");
  const [priceCents, setPriceCents] = useState("900");
  const [limits, setLimits] = useState<PlanLimits>(() => catalog.plans.find((plan) => plan.code === "starter" && plan.active)?.limits
    ?? catalog.plans[0]!.limits);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function createVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest("/api/v1/admin/plans", { method: "POST", body: JSON.stringify({
        code, priceCents: Number(priceCents), limits,
      }) }, z.object({ id: z.uuid() }));
      setStatus(copy.planVersionCreated);
      router.refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return <section className={`${workspace.section} ${styles.section}`}>
    <h2 className={workspace.cardTitle}>{copy.plansTitle}</h2>
    <p className={workspace.cardText}>{copy.paymentProvider}: {catalog.paymentMode}</p>
    <form className={styles.catalogForm} onSubmit={createVersion}>
      <h3>{copy.newVersionTitle}</h3>
      <label><FieldCaption required>{copy.planCode}</FieldCaption>
        <select onChange={(event) => {
          const next = event.target.value;
          setCode(next);
          const activePlan = catalog.plans.find((plan) => plan.code === next && plan.active);
          if (activePlan) {
            setPriceCents(String(activePlan.priceCents));
            setLimits(activePlan.limits);
          }
        }} value={code}>
          {(["explorer", "starter", "creator", "studio"] as const).map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label><FieldCaption required>{copy.priceCents}</FieldCaption>
        <input disabled={code === "explorer"} max={1000000} min={0}
          onChange={(event) => setPriceCents(event.target.value)} required type="number" value={priceCents} />
      </label>
      <PlanLimitsFields copy={copy.planLimits} limits={limits} onChange={setLimits} />
      <button className={workspace.primary} disabled={busy} type="submit">{copy.createVersion}</button>
      {status && <p aria-live="polite" className={styles.status} role="status">{status}</p>}
    </form>
    <div className={styles.versionList}>
      {catalog.plans.map((plan) => <PlanVersion key={plan.id} copy={copy} mode={catalog.paymentMode} plan={plan} />)}
    </div>
  </section>;
}

function PlanVersion({ copy, mode, plan }: { copy: Copy; mode: string; plan: AdminPlanVersion }) {
  const router = useRouter();
  const [productId, setProductId] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const mapping = plan.products.find((product) => product.paymentMode === mode);
  const dodoMode = mode === "test" || mode === "live";

  async function mapProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const product = productId.trim();
    if (!product) return;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest(`/api/v1/admin/plans/${plan.id}/product`, { method: "POST", body: JSON.stringify({
        paymentMode: mode, productId: product,
      }) }, z.object({ validated: z.literal(true) }));
      setStatus(copy.productVerified);
      setProductId("");
      router.refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  async function activate() {
    if (busy || !window.confirm(copy.confirmActivate.replace("{code}", plan.code).replace("{version}", String(plan.version)))) return;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest(`/api/v1/admin/plans/${plan.id}/activate`, { method: "POST", body: JSON.stringify({ confirm: true }) },
        z.object({ id: z.uuid() }));
      setStatus(copy.active);
      router.refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return <article className={`${workspace.panel} ${styles.versionCard}`}>
    <header className={styles.accountHeader}>
      <h3>{plan.code} · {copy.version} {plan.version}</h3>
      <span className={styles.badge}>{plan.active ? copy.active : copy.draft}</span>
    </header>
    <p className={workspace.cardText}>${(plan.priceCents / 100).toFixed(2)} USD · {plan.limits.credits} {copy.planLimits.credits}</p>
    <PlanLimitsSummary copy={copy.planLimits} limits={plan.limits} />
    {dodoMode && mapping && <p className={styles.verified}>{copy.productVerified}: {mapping.productId}</p>}
    {dodoMode && plan.code !== "explorer" && !mapping && <p className={styles.warning}>
      {plan.active && plan.version === 1 ? copy.legacyProduct : copy.productRequired}
    </p>}
    {dodoMode && plan.code !== "explorer" && !mapping && <form className={styles.inlineForm} onSubmit={mapProduct}>
      <label className={styles.grow}><FieldCaption required>{copy.productId}</FieldCaption>
        <input maxLength={80} onChange={(event) => setProductId(event.target.value)} required value={productId} /></label>
      <button className={workspace.secondary} disabled={busy || !productId.trim() || mode !== "test" && mode !== "live"} type="submit">
        {copy.mapProduct}
      </button>
    </form>}
    {!plan.active && <button className={workspace.primary} disabled={busy} onClick={() => void activate()} type="button">{copy.activate}</button>}
    {status && <p aria-live="polite" className={styles.status} role="status">{status}</p>}
  </article>;
}

export function ModelSettings({ models, copy }: { models: AdminModelVersion[]; copy: Copy }) {
  return <section className={`${workspace.section} ${styles.section}`}>
    <h2 className={workspace.cardTitle}>{copy.modelsTitle}</h2>
    <div className={styles.modelList}>
      {models.filter((model) => model.active).map((model) => <ModelVersion copy={copy} key={model.id} model={model} />)}
    </div>
  </section>;
}

function ModelVersion({ copy, model }: { copy: Copy; model: AdminModelVersion }) {
  const router = useRouter();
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
      setStatus(copy.modelSaved);
      router.refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return <form className={`${workspace.panel} ${styles.modelCard}`} onSubmit={submit}>
    <header className={styles.accountHeader}><h3>{model.code} · v{model.version}</h3></header>
    <label><FieldCaption required>{copy.planLimits.credits}</FieldCaption>
      <input max={1000000} min={1} onChange={(event) => setCredits(event.target.value)} required type="number" value={credits} />
    </label>
    <label className={styles.checkbox}><input checked={enabled} onChange={(event) => setEnabled(event.target.checked)} type="checkbox" />{copy.modelEnabled}</label>
    <button className={workspace.secondary} disabled={busy} type="submit">{copy.saveModel}</button>
    {status && <p aria-live="polite" className={styles.status} role="status">{status}</p>}
  </form>;
}
