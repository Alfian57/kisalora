"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  supportTicketCategories,
  supportTicketPriorities,
  type SupportTicketCategory,
  type SupportTicketPriority,
  type UserTicketDetail,
} from "@/modules/support/ticket-contracts";
import css from "./tickets-studio.module.css";

export function TicketCreateDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (detail: UserTicketDetail) => void;
}) {
  const t = useTranslations("tickets");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<SupportTicketCategory>("general");
  const [priority, setPriority] = useState<SupportTicketPriority>("normal");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  function resetAndClose() {
    if (busy) return;
    setError("");
    onClose();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, category, priority, body }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
        const msg = payload?.error?.code === "TICKET_LIMIT_REACHED" ? t("errorLimit") : t("errorGeneric");
        setError(msg);
        notifyError(msg);
        return;
      }
      const json = (await response.json()) as { data: UserTicketDetail };
      setSubject("");
      setCategory("general");
      setPriority("normal");
      setBody("");
      notifySuccess(t("createdSuccess"));
      onCreated(json.data);
      onClose();
    } catch {
      setError(t("errorGeneric"));
      notifyError(t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog
      ref={dialogRef}
      wide
      busy={busy}
      title={t("createTitle")}
      description={t("createSubtitle")}
      onClose={resetAndClose}
    >
      <form className={css.formGrid} onSubmit={handleSubmit}>
        <label className={css.field}>
          {t("subject")}
          <input
            required
            minLength={4}
            maxLength={160}
            disabled={busy}
            value={subject}
            placeholder={t("subjectPlaceholder")}
            onChange={(e) => setSubject(e.target.value)}
          />
        </label>

        <div className={css.twoCol}>
          <label className={css.field}>
            {t("category")}
            <select
              disabled={busy}
              value={category}
              onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
            >
              {supportTicketCategories.map((cat) => (
                <option key={cat} value={cat}>{t(`categories.${cat}`)}</option>
              ))}
            </select>
          </label>

          <label className={css.field}>
            {t("priority")}
            <select
              disabled={busy}
              value={priority}
              onChange={(e) => setPriority(e.target.value as SupportTicketPriority)}
            >
              {supportTicketPriorities.map((prio) => (
                <option key={prio} value={prio}>{t(`priorities.${prio}`)}</option>
              ))}
            </select>
          </label>
        </div>

        <label className={css.field}>
          {t("message")}
          <textarea
            required
            minLength={10}
            maxLength={4000}
            rows={5}
            disabled={busy}
            value={body}
            placeholder={t("messagePlaceholder")}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>

        {error && <p className={dialogStyles.error} role="alert">{error}</p>}

        <div className={dialogStyles.actions}>
          <button type="button" className={css.secondaryBtn} disabled={busy} onClick={resetAndClose}>
            {t("cancel")}
          </button>
          <button type="submit" className={css.primaryBtn} disabled={busy}>
            <Icon name="ticket" size={14} />
            {busy ? t("submitting") : t("submit")}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
