"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import { useClientPagination } from "@/app/use-client-pagination";
import dialogStyles from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { planCodes, type PlanCode } from "@/modules/plans/catalog";
import { adminRequest } from "./admin-api";
import { creditResetRunStatusLabel } from "./admin-enum-labels";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import { useAdminReauth } from "./use-admin-reauth";
import styles from "./admin.module.css";

export type CreditResetRunView = {
  id: string;
  status: string;
  eligibleUsers: number;
  replenishedUsers: number;
  totalCreditsGranted: number;
  breakdownByPlan: Record<string, { users: number; credits: number }>;
  startedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
};

export type CreditResetScheduleView = {
  id: string;
  name: string;
  description: string;
  scheduleType: "once" | "recurring_weekly" | "recurring_monthly";
  nextRunAt: string | null;
  lastRunAt: string | null;
  dayOfMonth: number | null;
  dayOfWeek: number | null;
  hourJakarta: number;
  minuteJakarta: number;
  targetPlanCodes: string[] | null;
  expiryDays: number;
  sendEmailNotice: boolean;
  active: boolean;
  runs: CreditResetRunView[];
};

export function CreditResetsConsole({
  initialSchedules,
  locale,
  title,
  description,
}: {
  initialSchedules: CreditResetScheduleView[];
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const fmtLocale = isId ? "id" : "en";
  const router = useRouter();
  const [schedules, setSchedules] = useState<CreditResetScheduleView[]>(initialSchedules);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmRun, setConfirmRun] = useState<CreditResetScheduleView | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CreditResetScheduleView | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const pagedSchedules = useClientPagination(schedules, 10);
  const { handleReauthError, reauthDialog } = useAdminReauth(isId);

  async function reload() {
    const res = await fetch("/api/v1/admin/credit-resets", { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as { data?: { items: CreditResetScheduleView[] } };
    if (json.data?.items) setSchedules(json.data.items);
  }

  async function runNow(scheduleId: string) {
    if (runningId) return;
    setRunningId(scheduleId);
    try {
      const res = await adminRequest(
        `/api/v1/admin/credit-resets/${scheduleId}/run-now`,
        { method: "POST" },
        z.object({
          duplicate: z.boolean(),
          run: z.object({
            replenishedUsers: z.number(),
            totalCreditsGranted: z.number(),
          }),
        }),
      );
      await reload();
      notifySuccess(
        isId
          ? `Reset selesai: ${res.run.replenishedUsers} pengguna diisi ulang (+${res.run.totalCreditsGranted} kredit).`
          : `Reset completed: ${res.run.replenishedUsers} users replenished (+${res.run.totalCreditsGranted} credits).`,
      );
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, async () => { await runNow(scheduleId); })) return;
      return isId ? "Gagal menjalankan reset kredit." : "Failed to execute credit reset.";
    } finally {
      setRunningId(null);
    }
  }

  async function toggleActive(item: CreditResetScheduleView) {
    try {
      await adminRequest(
        `/api/v1/admin/credit-resets/${item.id}`,
        { method: "PATCH", body: JSON.stringify({ active: !item.active }) },
        z.unknown(),
      );
      await reload();
      notifySuccess(isId ? "Status jadwal diperbarui." : "Schedule updated.");
    } catch (err) {
      if (handleReauthError(err, () => toggleActive(item))) return;
      notifyError(isId ? "Gagal memperbarui jadwal." : "Failed to update schedule.");
    }
  }

  async function removeSchedule(id: string) {
    try {
      await adminRequest(`/api/v1/admin/credit-resets/${id}`, { method: "DELETE" }, z.unknown());
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      notifySuccess(isId ? "Jadwal dihapus." : "Schedule deleted.");
    } catch (err) {
      if (handleReauthError(err, async () => { await removeSchedule(id); })) return;
      return isId ? "Gagal menghapus jadwal." : "Failed to delete schedule.";
    }
  }

  function scheduleTypeLabel(type: CreditResetScheduleView["scheduleType"]) {
    if (type === "once") return isId ? "Sekali jalan" : "One-time";
    if (type === "recurring_weekly") return isId ? "Mingguan" : "Weekly";
    return isId ? "Bulanan" : "Monthly";
  }

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={title}
        description={description}
        action={(
          <button type="button" className={workspace.primary} onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={15} />
            {isId ? "Buat Jadwal" : "Create Schedule"}
          </button>
        )}
      />

      {schedules.length === 0 ? (
        <AdminEmpty
          icon="refresh"
          title={isId ? "Belum ada jadwal reset kredit" : "No credit reset schedules yet"}
          description={
            isId
              ? "Jadwalkan pemulihan kuota kredit paket 100% (UTC+7) tanpa menyentuh kredit Top-Up pengguna."
              : "Schedule 100% plan-bucket credit replenishment (UTC+7) without touching purchased Top-Up credits."
          }
        />
      ) : (
        <>
          <div className={styles.modelList}>
            {pagedSchedules.items.map((s) => (
            <article key={s.id} className={`${workspace.panel} ${styles.voucherCard}`}>
              <header className={styles.voucherHeader}>
                <div className={styles.voucherIdentity}>
                  <h3 className={styles.voucherCodeTitle}>
                    <span>{s.name}</span>
                    <AdminStatus tone={s.active ? "success" : "neutral"}>
                      {s.active ? (isId ? "Aktif" : "Active") : (isId ? "Dijeda" : "Paused")}
                    </AdminStatus>
                  </h3>
                  <p className={styles.mutedBlock}>
                    {scheduleTypeLabel(s.scheduleType)} · {isId ? "Target" : "Plans"}: {s.targetPlanCodes?.join(", ") || (isId ? "Semua" : "All")} · {s.expiryDays}d
                  </p>
                </div>
                <div className={styles.voucherHeaderActions}>
                  <button
                    type="button"
                    className={workspace.primary}
                    disabled={runningId === s.id}
                    onClick={() => setConfirmRun(s)}
                  >
                    <Icon name="refresh" size={14} />
                    {runningId === s.id ? (isId ? "Menjalankan..." : "Running...") : (isId ? "Jalankan Sekarang" : "Run Now")}
                  </button>
                  <button type="button" className={workspace.secondary} onClick={() => void toggleActive(s)}>
                    {s.active ? (isId ? "Jeda" : "Pause") : (isId ? "Aktifkan" : "Resume")}
                  </button>
                  <Tooltip content={isId ? "Hapus jadwal" : "Delete schedule"} side="top">
                    <button
                      type="button"
                      className={styles.iconActionBtn}
                      data-tone="danger"
                      aria-label={`${isId ? "Hapus" : "Delete"} ${s.name}`}
                      onClick={() => setConfirmDelete(s)}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </Tooltip>
                </div>
              </header>

              <dl className={styles.voucherStatsGrid}>
                <div>
                  <dt>{isId ? "Jadwal Berikutnya" : "Next Run"}</dt>
                  <dd>{s.nextRunAt ? formatAppDateTime(s.nextRunAt, fmtLocale) : "—"}</dd>
                </div>
                <div>
                  <dt>{isId ? "Eksekusi Terakhir" : "Last Run"}</dt>
                  <dd>{s.lastRunAt ? formatAppDateTime(s.lastRunAt, fmtLocale) : "—"}</dd>
                </div>
                <div>
                  <dt>{isId ? "Total Riwayat" : "Run History"}</dt>
                  <dd>{s.runs.length}</dd>
                </div>
              </dl>

              {s.runs.length > 0 && (
                <div className={styles.runHistoryList}>
                  {s.runs.slice(0, 4).map((run) => (
                    <div key={run.id} className={styles.runHistoryRow}>
                      <AdminStatus tone={run.status === "COMPLETED" ? "success" : run.status === "FAILED" ? "danger" : "warning"}>
                        {creditResetRunStatusLabel(run.status, isId)}
                      </AdminStatus>
                      <span>{formatAppDateTime(run.startedAt, fmtLocale)}</span>
                      <span>
                        {run.replenishedUsers}/{run.eligibleUsers} {isId ? "pengguna" : "users"} · +{run.totalCreditsGranted} cr
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
          </div>
          <StudioPagination
            local
            page={pagedSchedules.pagination.page}
            totalPages={pagedSchedules.pagination.totalPages}
            total={pagedSchedules.pagination.total}
            pageSize={pagedSchedules.pagination.pageSize}
            itemCount={pagedSchedules.items.length}
          />
        </>
      )}

      <CreateResetScheduleDialog
        open={createOpen}
        isId={isId}
        onClose={() => setCreateOpen(false)}
        onCreated={async () => {
          setCreateOpen(false);
          await reload();
          router.refresh();
        }}
      />

      {confirmRun && (
        <ConfirmationDialog
          title={isId ? "Jalankan Reset Kredit Sekarang" : "Run Credit Reset Now"}
          label={isId ? "Jalankan Sekarang" : "Run Now"}
          message={
            isId
              ? `Jalankan jadwal "${confirmRun.name}" sekarang untuk memulihkan kuota kredit paket pengguna yang memenuhi syarat?`
              : `Execute schedule "${confirmRun.name}" immediately to replenish plan-bucket credits for eligible users?`
          }
          onConfirm={() => runNow(confirmRun.id)}
          onClose={() => setConfirmRun(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmationDialog
          title={isId ? "Hapus Jadwal Reset" : "Delete Reset Schedule"}
          label={isId ? "Hapus" : "Delete"}
          destructive
          message={
            isId
              ? `Hapus jadwal reset kredit "${confirmDelete.name}"? Riwayat eksekusi sebelumnya tetap tercatat di audit.`
              : `Delete credit reset schedule "${confirmDelete.name}"? Past run records remain in audit history.`
          }
          onConfirm={() => removeSchedule(confirmDelete.id)}
          onClose={() => setConfirmDelete(null)}
        />
      )}
      {reauthDialog}
    </div>
  );
}

function CreateResetScheduleDialog({
  open,
  isId,
  onClose,
  onCreated,
}: {
  open: boolean;
  isId: boolean;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [scheduleType, setScheduleType] = useState<"once" | "recurring_weekly" | "recurring_monthly">("once");
  const [runAtJakarta, setRunAtJakarta] = useState("");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [dayOfWeek, setDayOfWeek] = useState("1");
  const [hourJakarta, setHourJakarta] = useState("0");
  const [minuteJakarta, setMinuteJakarta] = useState("0");
  const [selectedPlans, setSelectedPlans] = useState<PlanCode[]>([]);
  const [expiryDays, setExpiryDays] = useState("30");
  const [sendEmailNotice, setSendEmailNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { handleReauthError, reauthDialog } = useAdminReauth(isId);

  function togglePlan(code: PlanCode) {
    setSelectedPlans((prev) => (prev.includes(code) ? prev.filter((p) => p !== code) : [...prev, code]));
  }

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      await adminRequest(
        "/api/v1/admin/credit-resets",
        {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            scheduleType,
            runAtJakarta: scheduleType === "once" ? runAtJakarta : null,
            dayOfMonth: scheduleType === "recurring_monthly" ? Number(dayOfMonth) || 1 : null,
            dayOfWeek: scheduleType === "recurring_weekly" ? Number(dayOfWeek) || 1 : null,
            hourJakarta: Number(hourJakarta) || 0,
            minuteJakarta: Number(minuteJakarta) || 0,
            targetPlanCodes: selectedPlans.length ? selectedPlans : null,
            expiryDays: Number(expiryDays) || 30,
            sendEmailNotice,
            active: true,
          }),
        },
        z.unknown(),
      );
      setName("");
      setRunAtJakarta("");
      setSelectedPlans([]);
      notifySuccess(
        isId
          ? "Jadwal bonus reset kredit berhasil dibuat (Asia/Jakarta UTC+7)."
          : "Bonus credit reset schedule created (Asia/Jakarta UTC+7).",
      );
      await onCreated();
    } catch (err) {
      if (handleReauthError(err, () => submit())) return;
      const msg = isId ? "Gagal membuat jadwal reset kredit." : "Failed to create credit reset schedule.";
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <StudioActionDialog
      open={open}
      wide
      busy={busy}
      title={isId ? "Buat Jadwal Reset Bonus Kredit" : "Create Bonus Credit Reset Schedule"}
      description={
        isId
          ? "Memulihkan kuota kredit paket ke 100% (Asia/Jakarta UTC+7) tanpa menyentuh saldo Top-Up."
          : "Replenishes plan-bucket credits to 100% (Asia/Jakarta UTC+7) without touching Top-Up credits."
      }
      onClose={onClose}
    >
      <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={submit} aria-busy={busy}>
        <div className={dialogStyles.cols2}>
          <label>
            <FieldCaption required>{isId ? "Nama Jadwal" : "Schedule Name"}</FieldCaption>
            <input
              required
              disabled={busy}
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isId ? "Contoh: Bonus Reset Ramadan" : "e.g. Holiday Bonus Reset"}
            />
          </label>
          <label>
            <FieldCaption required>{isId ? "Frekuensi" : "Frequency"}</FieldCaption>
            <select disabled={busy} value={scheduleType} onChange={(e) => setScheduleType(e.target.value as typeof scheduleType)}>
              <option value="once">{isId ? "Sekali Jalan (One-Time)" : "One-Time"}</option>
              <option value="recurring_weekly">{isId ? "Mingguan (Weekly)" : "Weekly Recurring"}</option>
              <option value="recurring_monthly">{isId ? "Bulanan (Monthly)" : "Monthly Recurring"}</option>
            </select>
          </label>

          {scheduleType === "once" ? (
            <label>
              <FieldCaption required>{isId ? "Waktu Eksekusi (UTC+7)" : "Run At (UTC+7)"}</FieldCaption>
              <input required disabled={busy} type="datetime-local" value={runAtJakarta} onChange={(e) => setRunAtJakarta(e.target.value)} />
            </label>
          ) : (
            <>
              {scheduleType === "recurring_monthly" && (
                <label>
                  <FieldCaption required>{isId ? "Tanggal (1–28)" : "Day of Month (1–28)"}</FieldCaption>
                  <input placeholder="1" disabled={busy} type="number" min={1} max={28} value={dayOfMonth} onChange={(e) => setDayOfMonth(e.target.value)} />
                </label>
              )}
              {scheduleType === "recurring_weekly" && (
                <label>
                  <FieldCaption required>{isId ? "Hari (0=Min .. 6=Sab)" : "Day of Week (0=Sun .. 6=Sat)"}</FieldCaption>
                  <input placeholder="1" disabled={busy} type="number" min={0} max={6} value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)} />
                </label>
              )}
              <label>
                <FieldCaption required>{isId ? "Jam (UTC+7)" : "Hour (UTC+7)"}</FieldCaption>
                <input placeholder="0" disabled={busy} type="number" min={0} max={23} value={hourJakarta} onChange={(e) => setHourJakarta(e.target.value)} />
              </label>
              <label>
                <FieldCaption required>{isId ? "Menit" : "Minute"}</FieldCaption>
                <input placeholder="0" disabled={busy} type="number" min={0} max={59} value={minuteJakarta} onChange={(e) => setMinuteJakarta(e.target.value)} />
              </label>
            </>
          )}

          <label>
            <FieldCaption>{isId ? "Masa Berlaku Bonus (hari)" : "Bonus Expiry (days)"}</FieldCaption>
            <input placeholder="30" disabled={busy} type="number" min={1} max={365} value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} />
          </label>
        </div>

        <div className={styles.inlineCheckRow}>
          <span className={styles.fieldLabelText}>
            {isId ? "Target Paket (kosong = semua):" : "Target Plans (empty = all):"}
          </span>
          {planCodes.map((code) => (
            <label key={code} className={styles.checkbox}>
              <input type="checkbox" disabled={busy} checked={selectedPlans.includes(code)} onChange={() => togglePlan(code)} />
              <span className={styles.capitalizeText}>{code}</span>
            </label>
          ))}
        </div>

        <label className={styles.checkbox}>
          <input type="checkbox" disabled={busy} checked={sendEmailNotice} onChange={(e) => setSendEmailNotice(e.target.checked)} />
          {isId ? "Kirim email notifikasi bonus kredit ke pengguna" : "Send branded email notification to replenished users"}
        </label>

        {error && <p className={styles.error} role="alert">{error}</p>}

        <div className={styles.formActions}>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={onClose}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button type="submit" className={workspace.primary} disabled={busy}>
            <Icon name="plus" size={15} />
            {busy ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan Jadwal" : "Create Schedule")}
          </button>
        </div>
      </form>
    </StudioActionDialog>
    {reauthDialog}
    </>
  );
}
