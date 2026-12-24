"use client";

import Link from "next/link";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import type { SupportChatMessageStatus } from "@/db/schema";
import type { AdminSupportSessionTranscript } from "@/modules/support/monitoring";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

export function statusTone(status: SupportChatMessageStatus): "success" | "warning" | "danger" | "neutral" {
  if (status === "answered") return "success";
  if (status === "out_of_scope") return "warning";
  if (status === "blocked_injection" || status === "blocked_off_topic" || status === "blocked_spam" || status === "rate_limited") {
    return "danger";
  }
  return "neutral";
}

export function statusLabel(status: SupportChatMessageStatus, isId: boolean): string {
  switch (status) {
    case "answered":
      return isId ? "Terjawab" : "Answered";
    case "blocked_off_topic":
      return isId ? "Blokir: Coding / Di luar topik" : "Blocked: Off-topic / Coding";
    case "blocked_injection":
      return isId ? "Blokir: Prompt Injection" : "Blocked: Prompt Injection";
    case "blocked_spam":
      return isId ? "Blokir: Spam" : "Blocked: Spam";
    case "out_of_scope":
      return isId ? "Di luar cakupan RAG" : "Out of RAG scope";
    case "rate_limited":
      return isId ? "Rate limit (429)" : "Rate limited (429)";
  }
}

export function SupportChatTranscript({
  transcript,
  loading,
  locale,
}: {
  transcript: AdminSupportSessionTranscript | null;
  loading: boolean;
  locale: string;
}) {
  const isId = locale === "id";
  const fmt = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  if (loading) {
    return (
      <section className={`${workspace.panel} ${styles.chatTranscriptPanel}`}>
        <p className={styles.muted}>{isId ? "Memuat transkrip percakapan..." : "Loading conversation transcript..."}</p>
      </section>
    );
  }

  if (!transcript) {
    return (
      <section className={`${workspace.panel} ${styles.chatTranscriptPanel}`}>
        <AdminEmpty
          icon="chat"
          title={isId ? "Pilih sesi percakapan" : "Select a conversation"}
          description={
            isId
              ? "Klik salah satu sesi di sebelah kiri untuk meninjau pesan, status pemblokiran, model AI, dan latensi respons."
              : "Choose a session on the left to inspect messages, guard status, AI model, and response latency."
          }
        />
      </section>
    );
  }

  const { session, messages } = transcript;
  const actorLabel = session.userEmail
    ? `${session.userName ?? "User"} (${session.userEmail})`
    : `${isId ? "Tamu" : "Guest"} #${session.visitorHash.slice(0, 8)}`;

  return (
    <section className={`${workspace.panel} ${styles.chatTranscriptPanel}`} aria-label={isId ? "Detail percakapan" : "Conversation detail"}>
      <header className={styles.panelHeader}>
        <div className={styles.identification}>
          <span className={styles.itemIcon}>
            <Icon name={session.userId ? "user" : "globe"} size={17} />
          </span>
          <div>
            <h2 className={workspace.cardTitle}>{actorLabel}</h2>
            <p className={`${styles.muted} ${styles.itemMetadata}`}>
              <span>{session.locale.toUpperCase()}</span>
              <span>{session.messageCount} {isId ? "pesan" : "messages"}</span>
              <span>{session.lastModelUsed}</span>
              <span>{fmt.format(new Date(session.lastMessageAt))}</span>
              {session.archivedAt && (
                <AdminStatus tone="neutral">{isId ? "Diarsipkan" : "Archived"}</AdminStatus>
              )}
              {session.blockedCount > 0 && (
                <AdminStatus tone="danger">
                  {session.blockedCount} {isId ? "diblokir" : "blocked"}
                </AdminStatus>
              )}
            </p>
          </div>
        </div>
        {session.userId && (
          <Link className={styles.chatQuickLink} href={`/${locale}/admin/accounts?account=${session.userId}`}>
            {isId ? "Lihat akun" : "Inspect account"} ↗
          </Link>
        )}
      </header>

      <div className={styles.chatTranscriptMessages}>
        {messages.map((msg) => (
          <article
            key={msg.id}
            className={styles.chatTranscriptBubble}
            data-role={msg.role}
          >
            <header className={styles.chatBubbleMeta}>
              <strong>{msg.role === "user" ? (isId ? "Pengguna" : "User") : (isId ? "Asisten" : "Assistant")}</strong>
              <span className={styles.muted}>{fmt.format(new Date(msg.createdAt))}</span>
              {msg.role === "assistant" && (
                <>
                  <AdminStatus tone={statusTone(msg.status)}>{statusLabel(msg.status, isId)}</AdminStatus>
                  <span className={styles.muted}>
                    {msg.responseMode} · {msg.modelUsed} · {msg.latencyMs}ms
                  </span>
                </>
              )}
              {msg.role === "user" && (
                <span className={styles.muted}>{msg.detectedLocale.toUpperCase()}</span>
              )}
            </header>
            <p className={styles.chatBubbleText}>{msg.content}</p>
            {msg.sources.length > 0 && (
              <div className={styles.chatBubbleSources}>
                {msg.sources.map((src, idx) => (
                  <span key={`${src.title}-${idx}`} className={styles.chatSourceTag}>
                    {src.title}
                  </span>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
