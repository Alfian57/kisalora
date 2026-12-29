"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl, useLocalBrowseSearch } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { ListRowsSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import workspace from "@/app/workspace.module.css";
import { parsePageParam } from "@/lib/pagination";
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
  initialPagination,
  locale,
  title,
  description,
}: {
  initialMetrics: SupportChatMetrics;
  initialItems: AdminSupportSessionItem[];
  initialPagination: { page: number; totalPages: number; total: number; limit: number };
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const { params, pushLocal } = useBrowseUrl();
  const status = params.get("status") ?? "all";
  const actorType = params.get("actorType") ?? "all";
  const lang = params.get("locale") ?? "all";
  const page = parsePageParam(params.get("page"), initialPagination.page);
  const { query: q, onSearch } = useLocalBrowseSearch("q");

  const [metrics, setMetrics] = useState(initialMetrics);
  const [items, setItems] = useState(initialItems);
  const [pagination, setPagination] = useState(initialPagination);
  const [busy, setBusy] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(params.get("session"));
  const [transcript, setTranscript] = useState<AdminSupportSessionTranscript | null>(null);
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  const mountedFilterRef = useRef(false);
  const loadedSessionRef = useRef<string | null>(null);
  const transcriptRequest = useRef(0);

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jakarta" });
  const blockRate =
    metrics.totalUserTurns > 0
      ? Math.round((metrics.blockedTurns / metrics.totalUserTurns) * 100)
      : 0;

  const fetchSessions = useCallback(async (opts: {
    status: string;
    actorType: string;
    lang: string;
    q: string;
    page: number;
  }) => {
    setBusy(true);
    try {
      const searchParams = new URLSearchParams();
      if (opts.status !== "all") searchParams.set("status", opts.status);
      if (opts.actorType !== "all") searchParams.set("actorType", opts.actorType);
      if (opts.lang !== "all") searchParams.set("locale", opts.lang);
      if (opts.q.trim()) searchParams.set("q", opts.q.trim());
      searchParams.set("page", String(opts.page));
      searchParams.set("limit", String(initialPagination.limit));
      const res = await fetch(`/api/v1/admin/support-chat/logs?${searchParams.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data: {
          metrics: SupportChatMetrics;
          items: AdminSupportSessionItem[];
          total: number;
          page: number;
          totalPages: number;
          limit: number;
        };
      };
      setMetrics(json.data.metrics);
      setItems(json.data.items);
      setPagination({
        page: json.data.page,
        totalPages: json.data.totalPages,
        total: json.data.total,
        limit: json.data.limit,
      });
    } finally {
      setBusy(false);
    }
  }, [initialPagination.limit]);

  useEffect(() => {
    if (!mountedFilterRef.current) {
      mountedFilterRef.current = true;
      return;
    }
    void fetchSessions({ status, actorType, lang, q, page });
  }, [actorType, fetchSessions, lang, page, q, status]);

  const openSession = useCallback(async (sessionId: string, syncUrl = true) => {
    const req = ++transcriptRequest.current;
    loadedSessionRef.current = sessionId;
    setSelectedId(sessionId);
    if (syncUrl) pushLocal({ session: sessionId });
    setLoadingTranscript(true);
    try {
      const res = await fetch(`/api/v1/admin/support-chat/logs/${encodeURIComponent(sessionId)}`, {
        cache: "no-store",
      });
      if (req !== transcriptRequest.current) return;
      if (!res.ok) {
        setTranscript(null);
        return;
      }
      const json = (await res.json()) as { data: AdminSupportSessionTranscript };
      if (req === transcriptRequest.current) setTranscript(json.data);
    } finally {
      if (req === transcriptRequest.current) setLoadingTranscript(false);
    }
  }, [pushLocal]);

  useEffect(() => {
    const urlSession = params.get("session");
    if (urlSession && urlSession !== loadedSessionRef.current) {
      void openSession(urlSession, false);
    }
  }, [openSession, params]);

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={title}
        description={description}
        action={(
          <Link className={workspace.secondary} href={`/${locale}/admin/models`}>
            <Icon name="sliders" size={15} />
            {isId ? "Atur model chat" : "Configure chat model"}
          </Link>
        )}
      />

      <dl className={styles.metricGrid}>
        <div className={styles.metric}>
          <dt><span>{isId ? "Sesi percakapan" : "Chat sessions"}</span><Icon name="chat" size={15} /></dt>
          <dd className={styles.metricValue}>{metrics.totalSessions}</dd>
          <dd className={styles.metricNote}>
            {metrics.sessions24h} {isId ? "dalam 24 jam terakhir" : "in the last 24h"}
          </dd>
        </div>

        <div className={styles.metric}>
          <dt><span>{isId ? "Total pertanyaan" : "Total questions"}</span><Icon name="list" size={15} /></dt>
          <dd className={styles.metricValue}>{metrics.totalUserTurns}</dd>
          <dd className={styles.metricNote}>
            {metrics.userTurns24h} {isId ? "dalam 24 jam" : "in 24h"} · {metrics.liveTurns} live / {metrics.localTurns} local
          </dd>
        </div>

        <div className={styles.metric}>
          <dt><span>{isId ? "Diblokir (anti-eksploitasi)" : "Blocked attempts"}</span><Icon name="warning" size={15} /></dt>
          <dd className={styles.metricValue}>{metrics.blockedTurns} ({blockRate}%)</dd>
          <dd className={styles.metricNote}>
            {isId ? "Coding" : "Off-topic"}: {metrics.blockedOffTopic} · Injection: {metrics.blockedInjection} · Spam: {metrics.blockedSpam}
          </dd>
        </div>

        <div className={styles.metric}>
          <dt><span>{isId ? "Model aktif" : "Active model"}</span><Icon name="sliders" size={15} /></dt>
          <dd className={styles.metricValue}>{metrics.activeSettingLabel}</dd>
          <dd className={styles.metricNote}>
            Runtime: {metrics.llmProviderMode} · {isId ? "Di luar RAG" : "Out of scope"}: {metrics.outOfScope}
          </dd>
        </div>
      </dl>

      <div className={`${workspace.panel} ${styles.filterBar}`} role="search" aria-label={title}>
        <select
          aria-label={isId ? "Status respons" : "Response status"}
          value={status}
          onChange={(e) => pushLocal({ status: e.target.value === "all" ? null : e.target.value }, true)}
        >
          <option value="all">{isId ? "Semua status" : "All statuses"}</option>
          <option value="answered">{isId ? "Terjawab" : "Answered"}</option>
          <option value="blocked_off_topic">{isId ? "Blokir: Coding / Di luar topik" : "Blocked: Off-topic / Coding"}</option>
          <option value="blocked_injection">{isId ? "Blokir: Injection" : "Blocked: Injection"}</option>
          <option value="blocked_spam">{isId ? "Blokir: Spam" : "Blocked: Spam"}</option>
          <option value="out_of_scope">{isId ? "Di luar cakupan RAG" : "Out of RAG scope"}</option>
          <option value="rate_limited">{isId ? "Rate limit (429)" : "Rate limited (429)"}</option>
        </select>

        <select
          aria-label={isId ? "Tipe pengunjung" : "Visitor type"}
          value={actorType}
          onChange={(e) => pushLocal({ actorType: e.target.value === "all" ? null : e.target.value }, true)}
        >
          <option value="all">{isId ? "Semua pengguna" : "All visitors"}</option>
          <option value="authenticated">{isId ? "Pengguna login" : "Signed-in users"}</option>
          <option value="guest">{isId ? "Tamu" : "Guests"}</option>
        </select>

        <select
          aria-label={isId ? "Bahasa" : "Language"}
          value={lang}
          onChange={(e) => pushLocal({ locale: e.target.value === "all" ? null : e.target.value }, true)}
        >
          <option value="all">{isId ? "Semua bahasa" : "All languages"}</option>
          <option value="id">Indonesia (ID)</option>
          <option value="en">English (EN)</option>
        </select>

        <div className={styles.searchField}>
          <Icon name="search" size={15} className={styles.searchFieldIcon} />
          <BrowseSearchInput
            query={q}
            onSearch={onSearch}
            label={isId ? "Cari sesi chat bantuan" : "Search support chat sessions"}
            placeholder={isId ? "Cari isi chat, email, atau model..." : "Search messages, email, or model..."}
          />
        </div>

        <Tooltip content={isId ? "Muat ulang sesi" : "Refresh sessions"} side="top">
          <button
            type="button"
            className={styles.iconActionBtn}
            aria-label={isId ? "Muat ulang sesi" : "Refresh sessions"}
            disabled={busy}
            onClick={() => void fetchSessions({ status, actorType, lang, q, page })}
          >
            <Icon name="refresh" size={15} />
          </button>
        </Tooltip>
      </div>

      <div className={styles.chatMonitorGrid}>
        <section className={styles.chatSessionList} aria-label={isId ? "Daftar sesi chat" : "Chat sessions"}>
          {busy ? (
            <ListRowsSkeleton label={isId ? "Memuat sesi chat…" : "Loading chat sessions…"} rows={5} compact />
          ) : items.length ? (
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
                    aria-current={selectedId === item.id ? "true" : undefined}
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
              <StudioPagination
                compact
                local
                page={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
                pageSize={pagination.limit}
                itemCount={items.length}
              />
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
