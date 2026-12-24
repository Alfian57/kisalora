"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import type {
  AdminSupportSessionItem,
  AdminSupportSessionTranscript,
  SupportChatMetrics,
} from "@/modules/support/monitoring";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import { SupportChatTranscript, statusLabel, statusTone } from "./support-chat-transcript";
import styles from "./admin.module.css";

export function SupportChatMonitor({
  initialMetrics,
  initialItems,
  initialNextCursor,
  locale,
  title,
  description,
}: {
  initialMetrics: SupportChatMetrics;
  initialItems: AdminSupportSessionItem[];
  initialNextCursor: string | null;
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const [metrics, setMetrics] = useState(initialMetrics);
  const [items, setItems] = useState(initialItems);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [status, setStatus] = useState("all");
  const [actorType, setActorType] = useState("all");
  const [lang, setLang] = useState("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<AdminSupportSessionTranscript | null>(null);
  const [loadingTranscript, setLoadingTranscript] = useState(false);

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const blockRate =
    metrics.totalUserTurns > 0
      ? Math.round((metrics.blockedTurns / metrics.totalUserTurns) * 100)
      : 0;

  async function fetchSessions(opts: { cursor?: string | null; append?: boolean } = {}) {
    setBusy(true);
    try {
      const params = new URLSearchParams();
      if (status !== "all") params.set("status", status);
      if (actorType !== "all") params.set("actorType", actorType);
      if (lang !== "all") params.set("locale", lang);
      if (q.trim()) params.set("q", q.trim());
      if (opts.cursor) params.set("cursor", opts.cursor);
      const res = await fetch(`/api/v1/admin/support-chat/logs?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data: { metrics: SupportChatMetrics; items: AdminSupportSessionItem[]; nextCursor: string | null };
      };
      setMetrics(json.data.metrics);
      setItems((prev) => (opts.append ? [...prev, ...json.data.items] : json.data.items));
      setNextCursor(json.data.nextCursor);
    } finally {
      setBusy(false);
    }
  }

  async function openSession(sessionId: string) {
    setSelectedId(sessionId);
    setLoadingTranscript(true);
    try {
      const res = await fetch(`/api/v1/admin/support-chat/logs/${encodeURIComponent(sessionId)}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setTranscript(null);
        return;
      }
      const json = (await res.json()) as { data: AdminSupportSessionTranscript };
      setTranscript(json.data);
    } finally {
      setLoadingTranscript(false);
    }
  }

  function handleFilter(event: FormEvent) {
    event.preventDefault();
    void fetchSessions({ append: false });
  }

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        icon="chat"
        title={title}
        description={description}
        action={
          <Link className={workspace.secondary} href={`/${locale}/admin/models`}>
            <Icon name="sliders" size={15} />
            {isId ? "Atur model chat" : "Configure chat model"}
          </Link>
        }
      />

      <dl className={styles.metricGrid}>
        <div className={`${workspace.panel} ${styles.metric}`}>
          <dt><Icon name="chat" size={16} />{isId ? "Sesi percakapan" : "Chat sessions"}</dt>
          <dd className={styles.metricValue}>{metrics.totalSessions}</dd>
          <dd className={styles.metricNote}>
            {metrics.sessions24h} {isId ? "dalam 24 jam terakhir" : "in the last 24h"}
          </dd>
        </div>

        <div className={`${workspace.panel} ${styles.metric}`}>
          <dt><Icon name="list" size={16} />{isId ? "Total pertanyaan" : "Total questions"}</dt>
          <dd className={styles.metricValue}>{metrics.totalUserTurns}</dd>
          <dd className={styles.metricNote}>
            {metrics.userTurns24h} {isId ? "dalam 24 jam" : "in 24h"} · {metrics.liveTurns} live / {metrics.localTurns} local
          </dd>
        </div>

        <div className={`${workspace.panel} ${styles.metric}`}>
          <dt><Icon name="warning" size={16} />{isId ? "Diblokir (anti-eksploitasi)" : "Blocked attempts"}</dt>
          <dd className={styles.metricValue}>{metrics.blockedTurns} ({blockRate}%)</dd>
          <dd className={styles.metricNote}>
            {isId ? "Coding" : "Off-topic"}: {metrics.blockedOffTopic} · Injection: {metrics.blockedInjection} · Spam: {metrics.blockedSpam}
          </dd>
        </div>

        <div className={`${workspace.panel} ${styles.metric}`}>
          <dt><Icon name="sliders" size={16} />{isId ? "Model aktif" : "Active model"}</dt>
          <dd className={styles.metricValue}>{metrics.activeSettingLabel}</dd>
          <dd className={styles.metricNote}>
            Runtime: {metrics.llmProviderMode} · {isId ? "Di luar RAG" : "Out of scope"}: {metrics.outOfScope}
          </dd>
        </div>
      </dl>

      <form className={`${workspace.panel} ${styles.chatFilterBar}`} onSubmit={handleFilter}>
        <select aria-label={isId ? "Status respons" : "Response status"} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">{isId ? "Semua status" : "All statuses"}</option>
          <option value="answered">{isId ? "Terjawab" : "Answered"}</option>
          <option value="blocked_off_topic">{isId ? "Blokir: Coding / Di luar topik" : "Blocked: Off-topic / Coding"}</option>
          <option value="blocked_injection">{isId ? "Blokir: Injection" : "Blocked: Injection"}</option>
          <option value="blocked_spam">{isId ? "Blokir: Spam" : "Blocked: Spam"}</option>
          <option value="out_of_scope">{isId ? "Di luar cakupan RAG" : "Out of RAG scope"}</option>
          <option value="rate_limited">{isId ? "Rate limit (429)" : "Rate limited (429)"}</option>
        </select>

        <select aria-label={isId ? "Tipe pengunjung" : "Visitor type"} value={actorType} onChange={(e) => setActorType(e.target.value)}>
          <option value="all">{isId ? "Semua pengguna" : "All visitors"}</option>
          <option value="authenticated">{isId ? "Pengguna login" : "Signed-in users"}</option>
          <option value="guest">{isId ? "Tamu" : "Guests"}</option>
        </select>

        <select aria-label={isId ? "Bahasa" : "Language"} value={lang} onChange={(e) => setLang(e.target.value)}>
          <option value="all">{isId ? "Semua bahasa" : "All languages"}</option>
          <option value="id">Indonesia (ID)</option>
          <option value="en">English (EN)</option>
        </select>

        <input
          type="search"
          placeholder={isId ? "Cari isi chat, email, atau model..." : "Search messages, email, or model..."}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />

        <button type="submit" className={workspace.primary} disabled={busy}>
          <Icon name="search" size={14} />
          {isId ? "Filter" : "Filter"}
        </button>

        <button
          type="button"
          className={workspace.secondary}
          disabled={busy}
          onClick={() => void fetchSessions({ append: false })}
        >
          <Icon name="refresh" size={14} />
          {isId ? "Muat ulang" : "Refresh"}
        </button>
      </form>

      <div className={styles.chatMonitorGrid}>
        <section className={styles.chatSessionList} aria-label={isId ? "Daftar sesi chat" : "Chat sessions"}>
          {items.length ? (
            <>
              {items.map((item) => {
                const actor = item.userEmail
                  ? item.userName || item.userEmail
                  : `${isId ? "Tamu" : "Guest"} #${item.visitorHash.slice(0, 8)}`;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`${workspace.panel} ${styles.chatSessionItem}`}
                    data-selected={selectedId === item.id ? "true" : undefined}
                    onClick={() => void openSession(item.id)}
                  >
                    <div className={styles.chatSessionTop}>
                      <strong>{actor}</strong>
                      <span className={styles.muted}>{fmt.format(new Date(item.lastMessageAt))}</span>
                    </div>
                    <p className={styles.chatSessionPreview}>
                      {item.lastUserPreview || (isId ? "(Tanpa pesan)" : "(No message)")}
                    </p>
                    <div className={styles.itemMetadata}>
                      <AdminStatus tone={statusTone(item.lastStatus)}>
                        {statusLabel(item.lastStatus, isId)}
                      </AdminStatus>
                      <span className={styles.muted}>{item.locale.toUpperCase()}</span>
                      <span className={styles.muted}>{item.messageCount} {isId ? "pesan" : "msgs"}</span>
                      {item.blockedCount > 0 && (
                        <AdminStatus tone="danger">
                          {item.blockedCount} {isId ? "blokir" : "blocked"}
                        </AdminStatus>
                      )}
                    </div>
                  </button>
                );
              })}
              {nextCursor && (
                <button
                  type="button"
                  className={workspace.secondary}
                  disabled={busy}
                  onClick={() => void fetchSessions({ cursor: nextCursor, append: true })}
                >
                  {busy ? (isId ? "Memuat..." : "Loading...") : (isId ? "Muat sesi lainnya" : "Load more sessions")}
                </button>
              )}
            </>
          ) : (
            <AdminEmpty
              icon="chat"
              title={isId ? "Belum ada sesi chat" : "No chat sessions yet"}
              description={
                isId
                  ? "Percakapan dari widget bantuan publik dan Studio akan muncul otomatis di sini."
                  : "Conversations from the public and Studio support widget will appear here automatically."
              }
            />
          )}
        </section>

        <SupportChatTranscript
          loading={loadingTranscript}
          locale={locale}
          transcript={transcript}
        />
      </div>
    </div>
  );
}
