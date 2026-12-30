"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { ConfirmationButton } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import { useClientPagination } from "@/app/use-client-pagination";
import { useLocale } from "next-intl";
import { StudioActionDialog } from "@/app/studio-action-dialog";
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
import { useAdminReauth } from "./use-admin-reauth";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";

type Copy = typeof messages.admin;
type PlanCatalog = { paymentMode: string; plans: AdminPlanVersion[] };

export function PlanCatalogControls({ catalog, copy }: { catalog: PlanCatalog; copy: Copy }) {
  const active = catalog.plans.filter((plan) => plan.active);
  const initial = active.find((plan) => plan.code === "starter") ?? active[0];
  const inactive = catalog.plans.filter((plan) => !plan.active);
  const pagedInactive = useClientPagination(inactive, 12);

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={copy.plansTitle}
        description={copy.plansDescription}
        action={initial ? <PlanDraftForm active={active} copy={copy} initial={initial} /> : undefined}
      />

      <PlanFeatureMatrix key={active.map((p) => `${p.id}:${JSON.stringify(p.limits)}`).join("|")} plans={active} copy={copy} />

      <section aria-labelledby="admin-active-plans" className={styles.sectionStack}>
        <header className={styles.panelHeader}>
          <h2 id="admin-active-plans" className={styles.sectionTitle}>{copy.activePlans}</h2>
          <dl className={styles.sectionMetadata}>
            <dt>{copy.paymentModeLabel}</dt>
            <dd>{catalog.paymentMode}</dd>
          </dl>
        </header>
        {active.length ? (
          <div className={styles.versionGrid}>
            {active.map((plan) => <PlanVersion key={plan.id} copy={copy} mode={catalog.paymentMode} plan={plan} />)}
          </div>
        ) : (
          <AdminEmpty icon="archive" title={copy.noActivePlans} />
        )}
      </section>

      <section aria-labelledby="admin-draft-plans" className={styles.sectionStack}>
        <header className={styles.panelHeader}>
          <h2 id="admin-draft-plans" className={styles.sectionTitle}>{copy.draftPlans}</h2>
        </header>
        {inactive.length ? (
          <>
            <div className={styles.versionGrid}>
              {pagedInactive.items.map((plan) => <PlanVersion key={plan.id} copy={copy} mode={catalog.paymentMode} plan={plan} />)}
            </div>
            <StudioPagination
              local
              page={pagedInactive.pagination.page}
              totalPages={pagedInactive.pagination.totalPages}
              total={pagedInactive.pagination.total}
              pageSize={pagedInactive.pagination.pageSize}
              itemCount={pagedInactive.items.length}
            />
          </>
        ) : (
          <AdminEmpty icon="archive" title={copy.emptyDraftPlans} />
        )}
      </section>
    </div>
  );
}

function PlanDraftForm({ active, copy, initial }: { active: AdminPlanVersion[]; copy: Copy; initial: AdminPlanVersion }) {
  const router = useRouter();
  const locale = useLocale();
  const { handleReauthError, reauthDialog } = useAdminReauth(locale === "id");
  const trigger = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(initial.code);
  const [priceCents, setPriceCents] = useState(String(initial.priceCents));
  const [annualPriceCents, setAnnualPriceCents] = useState(
    String(initial.annualPriceCents ?? Math.round(initial.priceCents * 12 * 0.8)),
  );
  const [limits, setLimits] = useState<PlanLimits>(initial.limits);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function createVersion(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest("/api/v1/admin/plans", {
        method: "POST",
        body: JSON.stringify({
          code,
          priceCents: Number(priceCents),
          annualPriceCents: code === "explorer" ? 0 : Number(annualPriceCents),
          limits,
        }),
      }, z.object({ id: z.uuid() }));
      const source = active.find((plan) => plan.code === code) ?? initial;
      setPriceCents(String(source.priceCents));
      setAnnualPriceCents(String(source.annualPriceCents ?? Math.round(source.priceCents * 12 * 0.8)));
      setLimits(source.limits);
      setOpen(false);
      notifySuccess(copy.planVersionCreated);
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, () => createVersion())) return;
      setStatus(copy.requestFailed);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        className={workspace.primary}
        aria-haspopup="dialog"
        onClick={() => {
          setStatus("");
          setOpen(true);
        }}
        type="button"
      >
        <Icon name="plus" size={16} />{copy.newVersionTitle}
      </button>
      <StudioActionDialog
        open={open}
        size="xl"
        className={styles.planDialog}
        title={copy.newVersionTitle}
        busy={busy}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        <form className={styles.catalogForm} onSubmit={createVersion} aria-busy={busy}>
          <fieldset className={styles.draftFields} disabled={busy}>
            <label>
              <FieldCaption required>{copy.planCode}</FieldCaption>
              <select
                autoFocus
                onChange={(event) => {
                  const plan = active.find((item) => item.code === event.target.value);
                  if (plan) {
                    setCode(plan.code);
                    setPriceCents(String(plan.priceCents));
                    setAnnualPriceCents(String(plan.annualPriceCents ?? Math.round(plan.priceCents * 12 * 0.8)));
                    setLimits(plan.limits);
                  }
                }}
                value={code}
              >
                {active.map(({ code: planCode }) => (
                  <option key={planCode} value={planCode}>
                    {planCode.charAt(0).toUpperCase() + planCode.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <FieldCaption required>{copy.priceCents}</FieldCaption>
              <AdminNumberInput
                disabled={code === "explorer"}
                max={1000000}
                min={0}
                placeholder="900"
                unit={copy.currencyCents}
                onChange={(event) => {
                  const next = event.target.value;
                  setPriceCents(next);
                  const parsed = Number(next);
                  if (code !== "explorer" && Number.isFinite(parsed) && parsed > 0) {
                    setAnnualPriceCents(String(Math.round(parsed * 12 * 0.8)));
                  }
                }}
                required
                value={priceCents}
              />
            </label>
            <label>
              <FieldCaption required>{copy.annualPriceCents}</FieldCaption>
              <AdminNumberInput
                disabled={code === "explorer"}
                max={12000000}
                min={0}
                placeholder="8640"
                unit={copy.currencyCents}
                onChange={(event) => setAnnualPriceCents(event.target.value)}
                required
                value={annualPriceCents}
              />
            </label>
            <PlanLimitsFields copy={copy} limits={limits} onChange={setLimits} />
          </fieldset>
          {status && <p className={styles.error} role="alert">{status}</p>}
          <div className={styles.formActions}>
            <button className={workspace.secondary} disabled={busy} onClick={() => setOpen(false)} type="button">
              {copy.cancelPlanDraft}
            </button>
            <button className={workspace.primary} disabled={busy} type="submit">
              {busy ? copy.working : copy.createVersion}
            </button>
          </div>
        </form>
      </StudioActionDialog>
      {reauthDialog}
    </>
  );
}

function PlanVersion({ copy, mode, plan }: { copy: Copy; mode: string; plan: AdminPlanVersion }) {
  const router = useRouter();
  const locale = useLocale();
  const { handleReauthError, reauthDialog } = useAdminReauth(locale === "id");
  const isId = locale === "id";
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: plan.currency, currencyDisplay: "code" });
  const quantity = formatAdminQuantity(locale, copy.quantity);
  const [busy, setBusy] = useState(false);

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
  const dodoNotice = plan.active && plan.version === 1 ? copy.legacyProduct : copy.productRequired;

  async function activate() {
    if (busy) return copy.working;
    setBusy(true);
    try {
      await adminRequest(`/api/v1/admin/plans/${plan.id}/activate`, {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      }, z.object({ id: z.uuid() }));
      notifySuccess(copy.active);
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, async () => { await activate(); })) return;
      return copy.requestFailed;
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`${workspace.panel} ${styles.versionCard}`}>
      <header className={styles.itemHeader}>
        <div>
          <h3 className={styles.planName}>{plan.code}</h3>
          <p className={styles.planVersionMeta}>{copy.version} {plan.version}</p>
        </div>
        <AdminStatus tone={plan.active ? "success" : "neutral"}>
          {plan.active ? copy.active : copy.inactivePlan}
        </AdminStatus>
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
          return (
            <>
              <div className={styles.keyValueRow}><dt>{isId ? "Margin normal (est.)" : "Est. margin"}</dt><dd>{normalPct}% ({money.format(normalMargin / 100)})</dd></div>
              <div className={styles.keyValueRow}><dt>{isId ? "Dengan KISALORA10" : "With KISALORA10"}</dt><dd>{promoPct}% ({money.format(promoMargin / 100)})</dd></div>
            </>
          );
        })()}
        {dodoMode && plan.code !== "explorer" && (
          <div className={styles.keyValueRow}>
            <dt>Dodo ({mode})</dt>
            <dd>
              <span className={styles.inlineActionRow}>
                <AdminStatus tone={allMapped ? "success" : "warning"}>
                  {allMapped
                    ? copy.productVerified
                    : (isId ? "Perlu dipetakan" : "Needs mapping")}
                </AdminStatus>
                {!allMapped && (
                  <Tooltip content={dodoNotice} side="top">
                    <button type="button" className={styles.inlineInfoBtn} aria-label={dodoNotice}>
                      <Icon name="info" size={14} />
                    </button>
                  </Tooltip>
                )}
              </span>
            </dd>
          </div>
        )}
      </dl>

      <div className={styles.planCardActions}>
        <PlanLimitsSummary copy={copy} limits={plan.limits} plan={`${plan.code} · ${copy.version} ${plan.version}`} />
        <PlanFeaturesEditDialog copy={copy} plan={plan} />
        {dodoMode && plan.code !== "explorer" && (
          <PlanDodoMappingDialog
            copy={copy}
            plan={plan}
            mode={mode}
            monthlyMapping={monthlyMapping?.productId ?? null}
            annualMapping={annualMapping?.productId ?? null}
            requiresAnnual={requiresAnnual}
            notice={!allMapped ? dodoNotice : null}
          />
        )}
        {!plan.active && (
          <div className={styles.planCardActivate}>
            <ConfirmationButton
              className={workspace.primary}
              disabled={busy || (dodoMode && plan.code !== "explorer" && !allMapped)}
              label={copy.activate}
              message={copy.confirmActivate.replace("{code}", plan.code).replace("{version}", String(plan.version))}
              onConfirm={activate}
            />
          </div>
        )}
      </div>
      {reauthDialog}
    </article>
  );
}

function PlanDodoMappingDialog({
  copy,
  plan,
  mode,
  monthlyMapping,
  annualMapping,
  requiresAnnual,
  notice,
}: {
  copy: Copy;
  plan: AdminPlanVersion;
  mode: string;
  monthlyMapping: string | null;
  annualMapping: string | null;
  requiresAnnual: boolean;
  notice: string | null;
}) {
  const router = useRouter();
  const locale = useLocale();
  const isId = locale === "id";
  const [open, setOpen] = useState(false);
  const [monthlyProductId, setMonthlyProductId] = useState("");
  const [annualProductId, setAnnualProductId] = useState("");
  const [busyInterval, setBusyInterval] = useState<"month" | "year" | null>(null);
  const [error, setError] = useState("");
  const { handleReauthError, reauthDialog } = useAdminReauth(isId);

  async function mapProduct(event: FormEvent<HTMLFormElement> | null, billingInterval: "month" | "year") {
    event?.preventDefault();
    if (busyInterval) return;
    const product = (billingInterval === "year" ? annualProductId : monthlyProductId).trim();
    if (!product) return;
    setBusyInterval(billingInterval);
    setError("");
    try {
      await adminRequest(`/api/v1/admin/plans/${plan.id}/product`, {
        method: "POST",
        body: JSON.stringify({ paymentMode: mode, billingInterval, productId: product }),
      }, z.object({ validated: z.literal(true) }));
      notifySuccess(copy.productVerified);
      if (billingInterval === "year") setAnnualProductId("");
      else setMonthlyProductId("");
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, () => mapProduct(null, billingInterval))) return;
      setError(copy.requestFailed);
    } finally {
      setBusyInterval(null);
    }
  }

  return (
    <div className={styles.planCardActivate}>
      <button
        type="button"
        className={workspace.secondary}
        aria-haspopup="dialog"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        <Icon name="link" size={14} />
        {isId ? "Pemetaan Dodo" : "Dodo mapping"}
      </button>

      <StudioActionDialog
        open={open}
        wide
        busy={busyInterval !== null}
        title={`${isId ? "Pemetaan Produk Dodo" : "Dodo Product Mapping"} · ${plan.code} v${plan.version}`}
        description={`Mode: ${mode}`}
        onClose={() => setOpen(false)}
      >
        <div className={`${styles.sectionStack} ${styles.dialogForm}`}>
          {notice && (
            <p className={styles.notice} data-tone="warning">{notice}</p>
          )}

          <div className={styles.dodoMappingSection}>
            <div className={styles.panelHeader}>
              <strong>{copy.intervalMonthly}</strong>
              <AdminStatus tone={monthlyMapping ? "success" : "warning"}>
                {monthlyMapping ? copy.productVerified : (isId ? "Belum dipetakan" : "Not mapped")}
              </AdminStatus>
            </div>
            {monthlyMapping ? (
              <code className={styles.tableMono}>{monthlyMapping}</code>
            ) : (
              <form className={styles.catalogProduct} onSubmit={(e) => void mapProduct(e, "month")} aria-busy={busyInterval === "month"}>
                <label className={styles.grow}>
                  <FieldCaption required>{copy.productId} ({copy.intervalMonthly})</FieldCaption>
                  <input
                    placeholder="pdt_…"
                    maxLength={80}
                    disabled={busyInterval !== null}
                    onChange={(event) => setMonthlyProductId(event.target.value)}
                    required
                    value={monthlyProductId}
                  />
                </label>
                <div className={styles.formActions}>
                  <button className={workspace.primary} disabled={busyInterval !== null || !monthlyProductId.trim()} type="submit">
                    {busyInterval === "month" ? copy.working : copy.mapProduct}
                  </button>
                </div>
              </form>
            )}
          </div>

          {requiresAnnual && (
            <div className={styles.dodoMappingSection}>
              <div className={styles.panelHeader}>
                <strong>{copy.intervalAnnual}</strong>
                <AdminStatus tone={annualMapping ? "success" : "warning"}>
                  {annualMapping ? copy.productVerified : (isId ? "Belum dipetakan" : "Not mapped")}
                </AdminStatus>
              </div>
              {annualMapping ? (
                <code className={styles.tableMono}>{annualMapping}</code>
              ) : (
                <form className={styles.catalogProduct} onSubmit={(e) => void mapProduct(e, "year")} aria-busy={busyInterval === "year"}>
                  <label className={styles.grow}>
                    <FieldCaption required>{copy.productId} ({copy.intervalAnnual})</FieldCaption>
                    <input
                      placeholder="pdt_…"
                      maxLength={80}
                      disabled={busyInterval !== null}
                      onChange={(event) => setAnnualProductId(event.target.value)}
                      required
                      value={annualProductId}
                    />
                  </label>
                  <div className={styles.formActions}>
                    <button className={workspace.primary} disabled={busyInterval !== null || !annualProductId.trim()} type="submit">
                      {busyInterval === "year" ? copy.working : copy.mapProduct}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {error && <p className={styles.error} role="alert">{error}</p>}
        </div>
      </StudioActionDialog>
      {reauthDialog}
    </div>
  );
}

function PlanFeaturesEditDialog({ copy, plan }: { copy: Copy; plan: AdminPlanVersion }) {
  const router = useRouter();
  const locale = useLocale();
  const { handleReauthError, reauthDialog } = useAdminReauth(locale === "id");
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [limits, setLimits] = useState<PlanLimits>(plan.limits);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function openDialog() {
    setLimits(plan.limits);
    setError("");
    setOpen(true);
  }

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await adminRequest(
        `/api/v1/admin/plans/${plan.id}/features`,
        { method: "PATCH", body: JSON.stringify({ limits }) },
        z.object({ id: z.uuid() }),
      );
      setOpen(false);
      notifySuccess(copy.planFeaturesSaved);
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, () => submit())) return;
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        className={workspace.secondary}
        aria-haspopup="dialog"
        aria-label={copy.editPlanFeatures}
        onClick={openDialog}
        type="button"
      >
        <Icon name="sliders" size={14} />{locale === "id" ? "Atur fitur" : "Edit"}
      </button>
      <StudioActionDialog
        open={open}
        size="xl"
        className={styles.planDialog}
        title={`${copy.editPlanFeatures} · ${plan.code} v${plan.version}`}
        busy={busy}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        <form className={styles.catalogForm} onSubmit={submit} aria-busy={busy}>
          <fieldset className={styles.draftFields} disabled={busy}>
            <PlanLimitsFields copy={copy} limits={limits} onChange={setLimits} />
          </fieldset>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={styles.formActions}>
            <button className={workspace.secondary} disabled={busy} onClick={() => setOpen(false)} type="button">
              {copy.cancelPlanDraft}
            </button>
            <button className={workspace.primary} disabled={busy} type="submit">
              <Icon name="save" size={16} />{busy ? copy.working : copy.savePlanFeatures}
            </button>
          </div>
        </form>
      </StudioActionDialog>
      {reauthDialog}
    </>
  );
}
