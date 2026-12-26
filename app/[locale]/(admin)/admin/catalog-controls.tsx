"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { ConfirmationButton } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { useLocale } from "next-intl";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { FieldCaption } from "@/app/form-fields";
import type messages from "@/messages/en.json";
import { notifySuccess } from "@/lib/ui/toast";
import { AdminEmpty, AdminHeading, AdminNumberInput, AdminStatus } from "./admin-ui";
import { formatAdminQuantity } from "./admin-format";
import { adminRequest } from "./admin-api";
import type { AdminPlanVersion } from "./admin-types";
import type { PlanLimits } from "@/modules/plans/catalog";
import { PlanFeatureMatrix } from "./plan-feature-matrix";
import { PlanLimitsFields, PlanLimitsSummary } from "./plan-limits-fields";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";

type Copy = typeof messages.admin;
type PlanCatalog = { paymentMode: string; plans: AdminPlanVersion[] };

export function PlanCatalogControls({ catalog, copy }: { catalog: PlanCatalog; copy: Copy }) {
  const active = catalog.plans.filter((plan) => plan.active);
  const initial = active.find((plan) => plan.code === "starter") ?? active[0];
  const inactive = catalog.plans.filter((plan) => !plan.active);
  return <div className={styles.pageStack}>
    <AdminHeading icon="layers" title={copy.plansTitle} description={copy.plansDescription} />
    <PlanFeatureMatrix key={active.map((p) => `${p.id}:${JSON.stringify(p.limits)}`).join("|")} plans={active} copy={copy} />
    <section aria-labelledby="admin-active-plans" className={styles.sectionStack}>
      <header className={styles.panelHeader}>
        <h2 id="admin-active-plans" className={styles.sectionTitle}>{copy.activePlans}</h2>
        <dl className={styles.sectionMetadata}><dt>{copy.paymentModeLabel}</dt><dd>{catalog.paymentMode}</dd></dl>
      </header>
      {active.length ? <div className={styles.versionGrid}>
        {active.map((plan) => <PlanVersion key={plan.id} copy={copy} mode={catalog.paymentMode} plan={plan} />)}
      </div> : <AdminEmpty icon="archive" title={copy.noActivePlans} />}
    </section>
    <section aria-labelledby="admin-draft-plans" className={styles.sectionStack}>
      <header className={styles.panelHeader}>
        <h2 id="admin-draft-plans" className={styles.sectionTitle}>{copy.draftPlans}</h2>
        {initial && <PlanDraftForm active={active} copy={copy} initial={initial} />}
      </header>
      {inactive.length ? <div className={styles.versionGrid}>
        {inactive.map((plan) => <PlanVersion key={plan.id} copy={copy} mode={catalog.paymentMode} plan={plan} />)}
      </div> : <AdminEmpty icon="archive" title={copy.emptyDraftPlans} />}
    </section>
  </div>;
}

function PlanDraftForm({ active, copy, initial }: { active: AdminPlanVersion[]; copy: Copy; initial: AdminPlanVersion }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [code, setCode] = useState(initial.code);
  const [priceCents, setPriceCents] = useState(String(initial.priceCents));
  const [annualPriceCents, setAnnualPriceCents] = useState(
    String(initial.annualPriceCents ?? Math.round(initial.priceCents * 12 * 0.8)),
  );
  const [limits, setLimits] = useState<PlanLimits>(initial.limits);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function createVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest("/api/v1/admin/plans", { method: "POST", body: JSON.stringify({
        code,
        priceCents: Number(priceCents),
        annualPriceCents: code === "explorer" ? 0 : Number(annualPriceCents),
        limits,
      }) }, z.object({ id: z.uuid() }));
      const source = active.find((plan) => plan.code === code) ?? initial;
      setPriceCents(String(source.priceCents));
      setAnnualPriceCents(String(source.annualPriceCents ?? Math.round(source.priceCents * 12 * 0.8)));
      setLimits(source.limits);
      dialog.current?.close();
      notifySuccess(copy.planVersionCreated);
      router.refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <>
    <button ref={trigger} className={workspace.primary} aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()} type="button">
      <Icon name="plus" size={17} />{copy.newVersionTitle}
    </button>
    <WorkspaceDialog ref={dialog} wide className={styles.planDialog} title={copy.newVersionTitle} busy={busy} onClose={() => trigger.current?.focus()}
      headerAction={<button className={styles.drawerClose} disabled={busy} type="button"
        aria-label={copy.closePlanDialog} onClick={() => dialog.current?.close()}><Icon name="close" /></button>}>
      <form className={styles.catalogForm} onSubmit={createVersion} aria-busy={busy}>
        <fieldset className={styles.draftFields} disabled={busy}>
          <label><FieldCaption required>{copy.planCode}</FieldCaption>
            <select autoFocus onChange={(event) => {
              const plan = active.find((item) => item.code === event.target.value);
              if (plan) {
                setCode(plan.code);
                setPriceCents(String(plan.priceCents));
                setAnnualPriceCents(String(plan.annualPriceCents ?? Math.round(plan.priceCents * 12 * 0.8)));
                setLimits(plan.limits);
              }
            }} value={code}>
              {active.map(({ code }) => <option key={code} value={code}>{code}</option>)}
            </select>
          </label>
          <label><FieldCaption required>{copy.priceCents}</FieldCaption>
            <AdminNumberInput disabled={code === "explorer"} max={1000000} min={0} unit={copy.currencyCents}
              onChange={(event) => {
                const next = event.target.value;
                setPriceCents(next);
                const parsed = Number(next);
                if (code !== "explorer" && Number.isFinite(parsed) && parsed > 0) {
                  setAnnualPriceCents(String(Math.round(parsed * 12 * 0.8)));
                }
              }} required value={priceCents} />
          </label>
          <label><FieldCaption required>{copy.annualPriceCents}</FieldCaption>
            <AdminNumberInput disabled={code === "explorer"} max={12000000} min={0} unit={copy.currencyCents}
              onChange={(event) => setAnnualPriceCents(event.target.value)} required value={annualPriceCents} />
          </label>
          <PlanLimitsFields copy={copy} limits={limits} onChange={setLimits} />
        </fieldset>
        {status && <p className={styles.error} role="alert">{status}</p>}
        <div className={styles.formActions}>
          <button className={workspace.secondary} disabled={busy} onClick={() => dialog.current?.close()} type="button">
            {copy.cancelPlanDraft}
          </button>
          <button className={workspace.primary} disabled={busy} type="submit">{busy ? copy.working : copy.createVersion}</button>
        </div>
      </form>
    </WorkspaceDialog>
  </>;
}

function PlanVersion({ copy, mode, plan }: { copy: Copy; mode: string; plan: AdminPlanVersion }) {
  const router = useRouter();
  const locale = useLocale();
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: plan.currency, currencyDisplay: "code" });
  const quantity = formatAdminQuantity(locale, copy.quantity);
  const [monthlyProductId, setMonthlyProductId] = useState("");
  const [annualProductId, setAnnualProductId] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const monthlyMapping = plan.products.find(
    (product) => product.paymentMode === mode && (product.billingInterval ?? "month") === "month",
  );
  const annualMapping = plan.products.find(
    (product) => product.paymentMode === mode && product.billingInterval === "year",
  );
  const dodoMode = mode === "test" || mode === "live";
  const annualPrice = plan.annualPriceCents ?? 0;
  const requiresAnnual = plan.code !== "explorer" && annualPrice > 0;
  const allMapped = Boolean(monthlyMapping && (!requiresAnnual || annualMapping));

  async function mapProduct(event: FormEvent<HTMLFormElement>, billingInterval: "month" | "year") {
    event.preventDefault();
    if (busy) return;
    const product = (billingInterval === "year" ? annualProductId : monthlyProductId).trim();
    if (!product) return;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest(`/api/v1/admin/plans/${plan.id}/product`, { method: "POST", body: JSON.stringify({
        paymentMode: mode, billingInterval, productId: product,
      }) }, z.object({ validated: z.literal(true) }));
      setStatus(copy.productVerified);
      if (billingInterval === "year") setAnnualProductId("");
      else setMonthlyProductId("");
      router.refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  async function activate() {
    if (busy) return copy.working;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest(`/api/v1/admin/plans/${plan.id}/activate`, { method: "POST", body: JSON.stringify({ confirm: true }) },
        z.object({ id: z.uuid() }));
      notifySuccess(copy.active);
      router.refresh();
    } catch {
      return copy.requestFailed;
    } finally {
      setBusy(false);
    }
  }

  return <article className={`${workspace.panel} ${styles.versionCard}`}>
    <header className={styles.itemHeader}>
      <div>
        <h3 className={styles.planName}>{plan.code}</h3>
        <p className={styles.muted} style={{ margin: "2px 0 0" }}>{copy.version} {plan.version}</p>
      </div>
      <AdminStatus tone={plan.active ? "success" : "neutral"}>{plan.active ? copy.active : copy.inactivePlan}</AdminStatus>
    </header>
    <dl className={styles.keyValueList}>
      <div className={styles.keyValueRow}><dt>{copy.monthlyPrice}</dt><dd>{money.format(plan.priceCents / 100)}</dd></div>
      {annualPrice > 0 && (
        <div className={styles.keyValueRow}><dt>{copy.annualPrice}</dt><dd>{money.format(annualPrice / 100)}</dd></div>
      )}
      <div className={styles.keyValueRow}><dt>{copy.planLimits.credits}</dt><dd>{quantity("credits", plan.limits.credits)}</dd></div>
      {plan.priceCents > 0 && (() => {
        const apiCeilingCents = Math.round(plan.limits.credits * 0.42);
        const normalFee = Math.round(plan.priceCents * 0.065) + 45;
        const normalMargin = plan.priceCents - apiCeilingCents - normalFee;
        const normalPct = Math.round((normalMargin / plan.priceCents) * 100);
        const promoDiscount = Math.min(Math.round(plan.priceCents * 0.1), 300);
        const promoPrice = Math.max(1, plan.priceCents - promoDiscount);
        const promoFee = Math.round(promoPrice * 0.065) + 45;
        const promoMargin = promoPrice - apiCeilingCents - promoFee;
        const promoPct = Math.round((promoMargin / promoPrice) * 100);
        return <>
          <div className={styles.keyValueRow}><dt>{locale === "id" ? "Margin normal (est.)" : "Est. margin"}</dt><dd>{normalPct}% ({money.format(normalMargin / 100)})</dd></div>
          <div className={styles.keyValueRow}><dt>{locale === "id" ? "Dengan KISALORA10" : "With KISALORA10"}</dt><dd>{promoPct}% ({money.format(promoMargin / 100)})</dd></div>
        </>;
      })()}
    </dl>
    {dodoMode && monthlyMapping && <div className={styles.productStatus}>
      <AdminStatus tone="success">{copy.productVerified} ({copy.intervalMonthly})</AdminStatus><span>{monthlyMapping.productId}</span>
    </div>}
    {dodoMode && annualMapping && <div className={styles.productStatus}>
      <AdminStatus tone="success">{copy.productVerified} ({copy.intervalAnnual})</AdminStatus><span>{annualMapping.productId}</span>
    </div>}
    {dodoMode && plan.code !== "explorer" && !allMapped && <p className={styles.notice} data-tone="warning">
      {plan.active && plan.version === 1 ? copy.legacyProduct : copy.productRequired}
    </p>}
    {dodoMode && plan.code !== "explorer" && !monthlyMapping && <form className={styles.catalogProduct} onSubmit={(e) => mapProduct(e, "month")} aria-busy={busy}>
      <label className={styles.grow}><FieldCaption required>{copy.productId} ({copy.intervalMonthly})</FieldCaption>
        <input maxLength={80} onChange={(event) => setMonthlyProductId(event.target.value)} required value={monthlyProductId} /></label>
      <button className={workspace.secondary} disabled={busy || !monthlyProductId.trim()} type="submit">
        {busy ? copy.working : copy.mapProduct}
      </button>
    </form>}
    {dodoMode && requiresAnnual && !annualMapping && <form className={styles.catalogProduct} onSubmit={(e) => mapProduct(e, "year")} aria-busy={busy}>
      <label className={styles.grow}><FieldCaption required>{copy.productId} ({copy.intervalAnnual})</FieldCaption>
        <input maxLength={80} onChange={(event) => setAnnualProductId(event.target.value)} required value={annualProductId} /></label>
      <button className={workspace.secondary} disabled={busy || !annualProductId.trim()} type="submit">
        {busy ? copy.working : copy.mapProduct}
      </button>
    </form>}
    {status && <p className={styles.status} role="status">{status}</p>}
    <div className={styles.planCardActions}>
      <PlanLimitsSummary copy={copy} limits={plan.limits} plan={`${plan.code} · ${copy.version} ${plan.version}`} />
      <PlanFeaturesEditDialog copy={copy} plan={plan} />
      {!plan.active && (
        <div className={styles.planCardActivate}>
          <ConfirmationButton className={workspace.primary} disabled={busy || (dodoMode && plan.code !== "explorer" && !allMapped)}
            label={copy.activate} message={copy.confirmActivate.replace("{code}", plan.code).replace("{version}", String(plan.version))}
            onConfirm={activate} />
        </div>
      )}
    </div>
  </article>;
}

function PlanFeaturesEditDialog({ copy, plan }: { copy: Copy; plan: AdminPlanVersion }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [limits, setLimits] = useState<PlanLimits>(plan.limits);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function open() {
    setLimits(plan.limits);
    setError("");
    dialog.current?.showModal();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await adminRequest(
        `/api/v1/admin/plans/${plan.id}/features`,
        { method: "PATCH", body: JSON.stringify({ limits }) },
        z.object({ id: z.uuid() }),
      );
      dialog.current?.close();
      notifySuccess(copy.planFeaturesSaved);
      router.refresh();
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  const locale = useLocale();
  return <>
    <button ref={trigger} className={workspace.secondary} aria-haspopup="dialog" aria-label={copy.editPlanFeatures} onClick={open} type="button">
      <Icon name="sliders" size={14} />{locale === "id" ? "Atur fitur" : "Edit"}
    </button>
    <WorkspaceDialog
      ref={dialog}
      wide
      className={styles.planDialog}
      title={`${copy.editPlanFeatures} · ${plan.code} v${plan.version}`}
      busy={busy}
      onClose={() => trigger.current?.focus()}
      headerAction={<button className={styles.drawerClose} disabled={busy} type="button"
        aria-label={copy.closePlanDialog} onClick={() => dialog.current?.close()}><Icon name="close" /></button>}
    >
      <form className={styles.catalogForm} onSubmit={submit} aria-busy={busy}>
        <fieldset className={styles.draftFields} disabled={busy}>
          <PlanLimitsFields copy={copy} limits={limits} onChange={setLimits} />
        </fieldset>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.formActions}>
          <button className={workspace.secondary} disabled={busy} onClick={() => dialog.current?.close()} type="button">
            {copy.cancelPlanDraft}
          </button>
          <button className={workspace.primary} disabled={busy} type="submit">
            <Icon name="save" size={16} />{busy ? copy.working : copy.savePlanFeatures}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  </>;
}
