"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { ChatThreadSkeleton } from "@/app/studio-skeletons";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  supportTicketPriorities,
  supportTicketStatuses,
  type AdminTicketDetail,
  type SupportTicketPriority,
  type SupportTicketStatus,
} from "@/modules/support/ticket-contracts";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import css from "./tickets-admin.module.css";

export function ticketStatusTone(status: SupportTicketStatus): "success" | "warning" | "danger" | "neutral" {
  if (status === "resolved" || status === "open") return "success";
  if (status === "in_progress" || status === "waiting_user") return "warning";
  return "neutral";
}

export function ticketPriorityTone(priority: SupportTicketPriority): "success" | "warning" | "danger" | "neutral" {
  if (priority === "urgent") return "danger";
  if (priority === "high") return "warning";
  return "neutral";
}

export function ticketStatusLabel(status: SupportTicketStatus, isId: boolean): string {
  const labels: Record<SupportTicketStatus, { id: string; en: string }> = {
    open: { id: "Terbuka", en: "Open" },
    in_progress: { id: "Diproses", en: "In Progress" },
    waiting_user: { id: "Menunggu User", en: "Waiting User" },
    resolved: { id: "Selesai", en: "Resolved" },
    closed: { id: "Ditutup", en: "Closed" },
  };
  return isId ? labels[status].id : labels[status].en;
}

export function ticketPriorityLabel(priority: SupportTicketPriority, isId: boolean): string {
  const labels: Record<SupportTicketPriority, { id: string; en: string }> = {
    low: { id: "Rendah", en: "Low" },
    normal: { id: "Normal", en: "Normal" },
    high: { id: "Tinggi", en: "High" },
    urgent: { id: "Mendesak", en: "Urgent" },
  };
  return isId ? labels[priority].id : labels[priority].en;
}

export function ticketCategoryLabel(category: string, isId: boolean): string {
  const labels: Record<string, { id: string; en: string }> = {
    general: { id: "Umum", en: "General" },
    billing: { id: "Tagihan & Kredit", en: "Billing & Credits" },
    technical: { id: "Kendala Teknis", en: "Technical" },
    account: { id: "Akun & Akses", en: "Account" },
    feature: { id: "Permintaan Fitur", en: "Feature Request" },
  };
  const found = labels[category];
  return found ? (isId ? found.id : found.en) : category;
}

export function AdminTicketDetailPanel({
  ticket,
  loading,
  locale,
  currentAdminId,
  onUpdated,
}: {
  ticket: AdminTicketDetail | null;
  loading: boolean;
  locale: string;
  currentAdminId: string;
  onUpdated: (updated: AdminTicketDetail) => void;
}) {
  const isId = locale === "id";
  const [replyBody, setReplyBody] = useState("");
  const [internalNote, setInternalNote] = useState(false);
  const [nextStatus, setNextStatus] = useState<"" | SupportTicketStatus>("");
  const [busyPatch, setBusyPatch] = useState(false);
  const [busyReply, setBusyReply] = useState(false);

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

  if (loading) {
    return (
      <section className={`${workspace.panel} ${css.detailShell}`}>
        <ChatThreadSkeleton label={isId ? "Memuat tiket..." : "Loading ticket..."} messages={3} />
      </section>
    );
  }

  if (!ticket) {
    return (
      <section className={`${workspace.panel} ${css.detailShell}`}>
        <AdminEmpty
          icon="ticket"
          title={isId ? "Pilih tiket untuk dikelola" : "Select a ticket to manage"}
          description={
            isId
              ? "Pilih tiket di daftar sebelah kiri untuk melihat detail percakapan, mengatur status, dan mengirim balasan."
              : "Choose a ticket from the queue on the left to inspect messages, update status, and reply."
          }
        />
      </section>
    );
  }

  async function patchTicket(payload: {
    status?: SupportTicketStatus;
    priority?: SupportTicketPriority;
    assign?: "me" | "unassign";
    lockReopen?: boolean;
  }) {
    if (!ticket || busyPatch) return;
    setBusyPatch(true);
    try {
      const res = await fetch(`/api/v1/admin/tickets/${encodeURIComponent(ticket.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal memperbarui tiket." : "Failed to update ticket.");
        return;
      }
      const json = (await res.json()) as { data: AdminTicketDetail };
      onUpdated(json.data);
      notifySuccess(isId ? "Tiket diperbarui." : "Ticket updated.");
    } catch {
      notifyError(isId ? "Gagal memperbarui tiket." : "Failed to update ticket.");
    } finally {
      setBusyPatch(false);
    }
  }

  async function handleReplySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ticket || !replyBody.trim() || busyReply) return;
    setBusyReply(true);
    try {
      const res = await fetch(`/api/v1/admin/tickets/${encodeURIComponent(ticket.id)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: replyBody.trim(),
          internalNote,
          ...(nextStatus && !internalNote ? { nextStatus } : {}),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal mengirim pesan." : "Failed to send message.");
        return;
      }
      const json = (await res.json()) as { data: AdminTicketDetail };
      setReplyBody("");
      setNextStatus("");
      onUpdated(json.data);
      notifySuccess(
        internalNote
          ? isId ? "Catatan internal ditambahkan." : "Internal note added."
          : isId ? "Balasan terkirim ke pengguna." : "Reply sent to user.",
      );
    } catch {
      notifyError(isId ? "Gagal mengirim pesan." : "Failed to send message.");
    } finally {
      setBusyReply(false);
    }
  }

  const assignedToMe = ticket.assignedAdminId === currentAdminId;

  return (
    <section className={`${workspace.panel} ${css.detailShell}`}>
      <header className={css.detailHeader}>
        <div className={css.headerMeta}>
          <span className={css.ticketCode}>
            {ticket.ticketNumber} · {ticketCategoryLabel(ticket.category, isId)}
          </span>
          <h2>{ticket.subject}</h2>
          <div className={css.userMeta}>
            <span>{isId ? "Pengguna:" : "User:"}</span>
            <Link className={css.userLink} href={`/${locale}/admin/accounts?account=${ticket.userId}`}>
              {ticket.userName || ticket.userEmail || ticket.userId}
            </Link>
            {ticket.userEmail && <span>({ticket.userEmail})</span>}
            <span>·</span>
            <span>{fmt.format(new Date(ticket.createdAt))} (UTC+7)</span>
          </div>
        </div>
        <div className={css.statusPair}>
          <AdminStatus tone={ticketStatusTone(ticket.status)}>
            {ticketStatusLabel(ticket.status, isId)}
          </AdminStatus>
          <AdminStatus tone={ticketPriorityTone(ticket.priority)}>
            {ticketPriorityLabel(ticket.priority, isId)}
          </AdminStatus>
          {ticket.status === "closed" && ticket.lockedByAdmin && (
            <AdminStatus tone="warning">
              {isId ? "Buka Ulang Terkunci" : "Reopen Locked"}
            </AdminStatus>
          )}
        </div>
      </header>

      <div className={css.controlsRow}>
        <label className={css.controlField}>
          <FieldCaption required>Status</FieldCaption>
          <select
            required
            disabled={busyPatch}
            value={ticket.status}
            onChange={(e) => void patchTicket({ status: e.target.value as SupportTicketStatus })}
          >
            {supportTicketStatuses.map((st) => (
              <option key={st} value={st}>{ticketStatusLabel(st, isId)}</option>
            ))}
          </select>
        </label>

        <label className={css.controlField}>
          <FieldCaption required>{isId ? "Prioritas" : "Priority"}</FieldCaption>
          <select
            required
            disabled={busyPatch}
            value={ticket.priority}
            onChange={(e) => void patchTicket({ priority: e.target.value as SupportTicketPriority })}
          >
            {supportTicketPriorities.map((pr) => (
              <option key={pr} value={pr}>{ticketPriorityLabel(pr, isId)}</option>
            ))}
          </select>
        </label>

        <div className={css.controlField}>
          <span>{isId ? "Penanggung jawab" : "Assignee"}</span>
          <div className={css.assignBox}>
            <button
              type="button"
              className={workspace.secondary}
              disabled={busyPatch}
              onClick={() => void patchTicket({ assign: assignedToMe ? "unassign" : "me" })}
            >
              <Icon name="user" size={14} />
              {assignedToMe
                ? isId ? "Lepas tugas" : "Unassign me"
                : ticket.assignedAdminName
                  ? isId ? `Ambil alih (${ticket.assignedAdminName})` : `Take over (${ticket.assignedAdminName})`
                  : isId ? "Tangani saya" : "Assign to me"}
            </button>
            {ticket.status === "closed" && (
              <button
                type="button"
                className={workspace.secondary}
                disabled={busyPatch}
                onClick={() => void patchTicket({ lockReopen: !ticket.lockedByAdmin })}
              >
                <Icon name="lock" size={14} />
                {ticket.lockedByAdmin
                  ? isId ? "Izinkan Buka Ulang" : "Allow Reopen"
                  : isId ? "Kunci Buka Ulang" : "Lock Reopen"}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className={css.thread}>
        {ticket.messages.map((msg) => (
          <article
            key={msg.id}
            className={css.msgCard}
            data-role={msg.authorRole}
            data-internal={msg.internalNote || undefined}
          >
            <div className={css.msgHead}>
              <span className={css.msgAuthor}>
                <Icon name={msg.internalNote ? "lock" : msg.authorRole === "admin" ? "ticket" : "user"} size={14} />
                {msg.authorName || (msg.authorRole === "admin" ? "Admin" : "User")}
                {msg.internalNote && (
                  <span className={css.internalLabel}>
                    · {isId ? "Catatan Internal" : "Internal Note"}
                  </span>
                )}
              </span>
              <span className={css.msgTime}>{fmt.format(new Date(msg.createdAt))} (UTC+7)</span>
            </div>
            <p className={css.msgBody}>{msg.body}</p>
          </article>
        ))}
      </div>

      <form className={css.composer} onSubmit={handleReplySubmit}>
        <div className={css.modeTabs}>
          <div className={css.modeGroup} role="group" aria-label={isId ? "Mode pesan" : "Message mode"}>
            <button
              type="button"
              className={css.modeBtn}
              aria-pressed={!internalNote}
              onClick={() => setInternalNote(false)}
            >
              {isId ? "Balas ke Pengguna" : "Public Reply"}
            </button>
            <button
              type="button"
              className={css.modeBtn}
              aria-pressed={internalNote}
              onClick={() => setInternalNote(true)}
            >
              {isId ? "Catatan Internal Staf" : "Internal Staff Note"}
            </button>
          </div>
        </div>

        <textarea
          rows={4}
          required
          minLength={2}
          maxLength={4000}
          disabled={busyReply}
          value={replyBody}
          placeholder={
            internalNote
              ? isId ? "Tulis catatan internal (tidak terlihat oleh pengguna)..." : "Write an internal note (hidden from user)..."
              : isId ? "Tulis balasan untuk pengguna..." : "Write a reply to the user..."
          }
          aria-label={internalNote ? (isId ? "Catatan internal" : "Internal note") : (isId ? "Balasan" : "Reply")}
          onChange={(e) => setReplyBody(e.target.value)}
        />

        <div className={css.composerFoot}>
          {!internalNote ? (
            <select
              className={css.nextStatusSelect}
              aria-label={isId ? "Status setelah balas" : "Status after reply"}
              value={nextStatus}
              disabled={busyReply}
              onChange={(e) => setNextStatus(e.target.value as "" | SupportTicketStatus)}
            >
              <option value="">{isId ? "Status otomatis (Menunggu User)" : "Auto status (Waiting User)"}</option>
              {supportTicketStatuses.map((st) => (
                <option key={st} value={st}>
                  {isId ? `Set status: ${ticketStatusLabel(st, true)}` : `Set status: ${ticketStatusLabel(st, false)}`}
                </option>
              ))}
            </select>
          ) : (
            <span className={css.internalHint}>
              {isId ? "Hanya terlihat oleh admin." : "Visible to admins only."}
            </span>
          )}

          <button type="submit" className={workspace.primary} disabled={busyReply || !replyBody.trim()}>
            {internalNote && <Icon name="lock" size={14} />}
            {busyReply
              ? isId ? "Mengirim..." : "Sending..."
              : internalNote
                ? isId ? "Simpan Catatan" : "Add Note"
                : isId ? "Kirim Balasan" : "Send Reply"}
          </button>
        </div>
      </form>
    </section>
  );
}
