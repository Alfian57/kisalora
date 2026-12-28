"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import dialogStyles from "@/app/dialog.module.css";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import workspace from "@/app/workspace.module.css";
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
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<SupportTicketCategory>("general");
  const [priority, setPriority] = useState<SupportTicketPriority>("normal");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
    <StudioActionDialog
      open={open}
      wide
      busy={busy}
      title={t("createTitle")}
      description={t("createSubtitle")}
      onClose={resetAndClose}
    >
      <form className={css.formGrid} onSubmit={handleSubmit}>
        <label className="studioField">
          <FieldCaption required>{t("subject")}</FieldCaption>
          <input
            className={workspace.input}
            required
            minLength={4}
            maxLength={160}
            disabled={busy}
            value={subject}
            placeholder={t("subjectPlaceholder")}
            onChange={(e) => setSubject(e.target.value)}
          />
        </label>

        <div className={dialogStyles.cols2}>
          <label className="studioField">
            <FieldCaption required>{t("category")}</FieldCaption>
            <select
              className={workspace.input}
              required
              disabled={busy}
              value={category}
              onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
            >
              {supportTicketCategories.map((cat) => (
                <option key={cat} value={cat}>{t(`categories.${cat}`)}</option>
              ))}
            </select>
          </label>

          <label className="studioField">
            <FieldCaption required>{t("priority")}</FieldCaption>
            <select
              className={workspace.input}
              required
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

        <label className="studioField">
          <FieldCaption required>{t("message")}</FieldCaption>
          <textarea
            className={workspace.input}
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
          <button type="button" className={workspace.secondary} disabled={busy} onClick={resetAndClose}>
            {t("cancel")}
          </button>
          <button type="submit" className={workspace.primary} disabled={busy}>
            {busy ? t("submitting") : t("submit")}
          </button>
        </div>
      </form>
    </StudioActionDialog>
  );
}
