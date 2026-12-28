"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { planCodes, type PlanCode } from "@/modules/plans/catalog";
import { adminRequest } from "./admin-api";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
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
  const [runningId, setRunningId] = useState<string | null>(null);

  async function reload() {
    const res = await fetch("/api/v1/admin/credit-resets", { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as { data?: { items: CreditResetScheduleView[] } };
    if (json.data?.items) setSchedules(json.data.items);
  }

  function togglePlan(code: PlanCode) {
    setSelectedPlans((prev) => (prev.includes(code) ? prev.filter((p) => p !== code) : [...prev, code]));
  }

  async function createSchedule(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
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
      await reload();
      notifySuccess(isId ? "Jadwal bonus reset kredit berhasil dibuat (Asia/Jakarta UTC+7)." : "Bonus credit reset schedule created (Asia/Jakarta UTC+7).");
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal membuat jadwal reset kredit." : "Failed to create credit reset schedule.");
    } finally {
      setBusy(false);
    }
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
    } catch {
      notifyError(isId ? "Gagal menjalankan reset kredit." : "Failed to execute credit reset.");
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
    } catch {
      notifyError(isId ? "Gagal memperbarui jadwal." : "Failed to update schedule.");
    }
  }

  async function removeSchedule(id: string) {
    try {
      await adminRequest(`/api/v1/admin/credit-resets/${id}`, { method: "DELETE" }, z.unknown());
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      notifySuccess(isId ? "Jadwal dihapus." : "Schedule deleted.");
    } catch {
      notifyError(isId ? "Gagal menghapus jadwal." : "Failed to delete schedule.");
    }
  }

  return (
    <div className={styles.pageStack}>
      <AdminHeading icon="refresh" title={title} description={description} />

      <form className={`${workspace.panel} ${styles.adminForm}`} onSubmit={createSchedule} aria-busy={busy}>
        <h2 className={styles.sectionTitle}>{isId ? "Buat Jadwal Reset Bonus Kredit (UTC+7)" : "Create Bonus Credit Reset Schedule (UTC+7)"}</h2>
        <p className={styles.muted} style={{ margin: 0 }}>
          {isId
            ? "Memulihkan kuota kredit paket tiap user kembali 100% (Explorer 30, Starter 450, Creator 1.400, Studio 4.200) tanpa mengurangi kredit Top-Up."
            : "Replenishes every eligible user's plan-bucket credits back to 100% of their active plan quota without touching purchased Top-Up credits."}
        </p>

        <div className={styles.adminFormGrid}>
          <label>
            <FieldCaption required>{isId ? "Nama Jadwal" : "Schedule Name"}</FieldCaption>
            <input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ramadan Bonus Reset" />
          </label>
          <label>
            <FieldCaption required>{isId ? "Frekuensi" : "Frequency"}</FieldCaption>
            <select value={scheduleType} onChange={(e) => setScheduleType(e.target.value as typeof scheduleType)}>
              <option value="once">{isId ? "Sekali Jalan (One-Time)" : "One-Time"}</option>
              <option value="recurring_weekly">{isId ? "Mingguan (Weekly)" : "Weekly Recurring"}</option>
              <option value="recurring_monthly">{isId ? "Bulanan (Monthly)" : "Monthly Recurring"}</option>
            </select>
          </label>

          {scheduleType === "once" ? (
            <label>
              <FieldCaption required>{isId ? "Waktu Eksekusi (Asia/Jakarta UTC+7)" : "Run At (Asia/Jakarta UTC+7)"}</FieldCaption>
              <input required type="datetime-local" value={runAtJakarta} onChange={(e) => setRunAtJakarta(e.target.value)} />
            </label>
          ) : (
            <>
              {scheduleType === "recurring_monthly" && (
                <label>
                  <FieldCaption>{isId ? "Tanggal (1–28)" : "Day of Month (1–28)"}</FieldCaption>
                  <input type="number" min={1} max={28} value={dayOfMonth} onChange={(e) => setDayOfMonth(e.target.value)} />
                </label>
              )}
              {scheduleType === "recurring_weekly" && (
                <label>
                  <FieldCaption>{isId ? "Hari (0=Min .. 6=Sab)" : "Day of Week (0=Sun .. 6=Sat)"}</FieldCaption>
                  <input type="number" min={0} max={6} value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)} />
                </label>
              )}
              <label>
                <FieldCaption>{isId ? "Jam (UTC+7)" : "Hour (UTC+7)"}</FieldCaption>
                <input type="number" min={0} max={23} value={hourJakarta} onChange={(e) => setHourJakarta(e.target.value)} />
              </label>
              <label>
                <FieldCaption>{isId ? "Menit" : "Minute"}</FieldCaption>
                <input type="number" min={0} max={59} value={minuteJakarta} onChange={(e) => setMinuteJakarta(e.target.value)} />
              </label>
            </>
          )}

          <label>
            <FieldCaption>{isId ? "Masa Berlaku Bonus (hari)" : "Bonus Expiry (days)"}</FieldCaption>
            <input type="number" min={1} max={365} value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} />
          </label>
        </div>

        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: "0.85rem", fontWeight: 600 }}>
            {isId ? "Target Paket (kosong = semua):" : "Target Plans (empty = all):"}
          </span>
          {planCodes.map((code) => (
            <label key={code} className={styles.checkbox}>
              <input type="checkbox" checked={selectedPlans.includes(code)} onChange={() => togglePlan(code)} />
              {code}
            </label>
          ))}
        </div>

        <label className={styles.checkbox}>
          <input type="checkbox" checked={sendEmailNotice} onChange={(e) => setSendEmailNotice(e.target.checked)} />
          {isId ? "Kirim email notifikasi bonus kredit ke pengguna yang menerima" : "Send branded email notification to replenished users"}
        </label>

        <div className={styles.formActions}>
          <button type="submit" className={workspace.primary} disabled={busy}>
            <Icon name="plus" size={15} />
            {busy ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan Jadwal" : "Create Schedule")}
          </button>
        </div>
      </form>

      {schedules.length === 0 ? (
        <AdminEmpty icon="refresh" title={isId ? "Belum ada jadwal reset kredit" : "No credit reset schedules yet"} />
      ) : (
        <div className={styles.modelList}>
          {schedules.map((s) => (
            <article key={s.id} className={`${workspace.panel} ${styles.voucherCard}`}>
              <header className={styles.voucherHeader}>
                <div className={styles.voucherIdentity}>
                  <h3 className={styles.voucherCodeTitle}>
                    <span>{s.name}</span>
                    <AdminStatus tone={s.active ? "success" : "neutral"}>{s.active ? (isId ? "Aktif" : "Active") : (isId ? "Nonaktif" : "Paused")}</AdminStatus>
                  </h3>
                  <p className={styles.muted} style={{ margin: 0 }}>
                    {s.scheduleType} · {isId ? "Target" : "Plans"}: {s.targetPlanCodes?.join(", ") || (isId ? "Semua" : "All")} · {s.expiryDays}d
                  </p>
                </div>
                <div className={styles.voucherHeaderActions}>
                  <button
                    type="button"
                    className={workspace.primary}
                    disabled={runningId === s.id}
                    onClick={() => void runNow(s.id)}
                  >
                    <Icon name="refresh" size={14} />
                    {runningId === s.id ? (isId ? "Menjalankan..." : "Running...") : (isId ? "Jalankan Sekarang" : "Run Now")}
                  </button>
                  <button type="button" className={workspace.secondary} onClick={() => void toggleActive(s)}>
                    {s.active ? (isId ? "Jeda" : "Pause") : (isId ? "Aktifkan" : "Resume")}
                  </button>
                  <button type="button" className={workspace.secondary} onClick={() => void removeSchedule(s.id)}>
                    <Icon name="trash" size={14} />
                  </button>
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
                <div style={{ display: "grid", gap: "0.35rem", fontSize: "0.84rem", marginTop: "0.5rem" }}>
                  {s.runs.slice(0, 4).map((run) => (
                    <div key={run.id} style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", opacity: 0.9 }}>
                      <AdminStatus tone={run.status === "COMPLETED" ? "success" : run.status === "FAILED" ? "danger" : "warning"}>
                        {run.status}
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
      )}
    </div>
  );
}
