"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { ChatThreadSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import emblem from "@/public/brand/kisalora-emblem-transparent.png";
import { SupportChatMessage } from "./support-chat-message";
import css from "./support-chat-widget.module.css";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Array<{ title: string; href?: string }>;
};

const STORAGE_KEY = "kisalora:support-chat:v1";

const sourceSchema = z.object({
  title: z.string(),
  href: z.string().optional(),
});

const storedMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  sources: z.array(sourceSchema).optional(),
});

const postResponseSchema = z.object({
  data: z.object({
    reply: z.string(),
    sources: z.array(sourceSchema),
  }),
});

const historyResponseSchema = z.object({
  data: z.object({
    sessionId: z.string().nullable(),
    messages: z.array(storedMessageSchema),
  }),
});

function welcomeMessage(isId: boolean): ChatMessage {
  return {
    id: "welcome",
    role: "assistant",
    content: isId
      ? "Halo! Saya asisten dukungan Kisalora. Tanyakan seputar paket, kredit AI, voucher KISALORA10, pilihan model, avatar, atau integrasi MCP."
      : "Hello! I'm the Kisalora support assistant. Ask about plans, AI credits, the KISALORA10 voucher, model options, avatars, or MCP setup.",
  };
}

function readCachedMessages(): ChatMessage[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = z.array(storedMessageSchema).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.slice(-40) : [];
  } catch {
    return [];
  }
}

function writeCachedMessages(messages: ChatMessage[]) {
  try {
    const persistable = messages.filter((m) => m.id !== "welcome").slice(-40);
    if (persistable.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persistable));
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function SupportChatWidget({ locale }: { locale: string }) {
  const isId = locale === "id";
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [welcomeMessage(isId)]);
  const hydratedRef = useRef(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const msgSeqRef = useRef(0);
  const nextMsgId = (prefix: string) => {
    msgSeqRef.current += 1;
    return `${prefix}-${msgSeqRef.current}`;
  };

  // Restore persisted history on mount: authoritative server sync with localStorage fallback
  useEffect(() => {
    let active = true;
    const cached = readCachedMessages();

    void fetch("/api/v1/support/chat", { cache: "no-store" })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          if (cached.length > 0) setMessages([welcomeMessage(isId), ...cached]);
          return;
        }
        const parsed = historyResponseSchema.safeParse(await res.json());
        if (!parsed.success || !active) return;
        const serverMessages = parsed.data.data.messages;
        if (serverMessages.length > 0) {
          setMessages([welcomeMessage(isId), ...serverMessages]);
          writeCachedMessages(serverMessages);
        } else if (parsed.data.data.sessionId === null && cached.length > 0) {
          // Keep cached messages only if server has no active session cookie yet
          setMessages([welcomeMessage(isId), ...cached]);
          writeCachedMessages(cached);
        }
      })
      .catch(() => {
        // Keep localStorage cache on transient network issue
        if (active && cached.length > 0) {
          setMessages([welcomeMessage(isId), ...cached]);
        }
      })
      .finally(() => {
        if (active) {
          hydratedRef.current = true;
          setLoadingHistory(false);
        }
      });

    return () => {
      active = false;
    };
  }, [isId]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    writeCachedMessages(messages);
  }, [messages]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages, open]);

  const tooltipText = isId ? "Tanya Bantuan Kisalora" : "Ask Kisalora Support";
  const launcherLabel = open
    ? isId
      ? "Tutup chat bantuan Kisalora"
      : "Close Kisalora support chat"
    : isId
      ? "Buka chat bantuan Kisalora"
      : "Open Kisalora support chat";

  const quickPrompts = isId
    ? ["Apa voucher diskon yang aktif?", "Bagaimana cara hubungkan MCP?", "Paket & kredit AI apa saja?"]
    : ["What discount vouchers exist?", "How do I connect MCP?", "Which AI models & plans exist?"];

  async function resetChat() {
    if (busy) return;
    setMessages([welcomeMessage(isId)]);
    writeCachedMessages([]);
    try {
      await fetch("/api/v1/support/chat", { method: "DELETE" });
    } catch {
      // Local reset already applied
    }
  }

  async function sendText(rawText: string) {
    const content = rawText.trim().slice(0, 500);
    if (!content || busy) return;

    const userMsg: ChatMessage = { id: nextMsgId("u"), role: "user", content };
    const updatedMessages = [...messages, userMsg];
    const recentForApi = updatedMessages.filter((m) => m.id !== "welcome").slice(-8);
    setMessages(updatedMessages);
    setInput("");
    setBusy(true);

    try {
      const response = await fetch("/api/v1/support/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locale: isId ? "id" : "en",
          messages: recentForApi.map((m) => ({ role: m.role, content: m.content.slice(0, 500) })),
        }),
      });
      if (!response.ok) {
        const retryAfterRaw = Number(response.headers.get("Retry-After") ?? "0");
        const retrySeconds = Number.isFinite(retryAfterRaw) && retryAfterRaw > 0 ? retryAfterRaw : 0;
        setMessages((prev) => [
          ...prev,
          {
            id: nextMsgId("e1"),
            role: "assistant",
            content:
              response.status === 429
                ? isId
                  ? retrySeconds
                    ? `Terlalu banyak pesan dalam waktu singkat. Coba lagi dalam ${retrySeconds} detik.`
                    : "Terlalu banyak pertanyaan dalam waktu singkat. Coba lagi beberapa saat."
                  : retrySeconds
                    ? `Too many messages sent recently. Please try again in ${retrySeconds} seconds.`
                    : "Too many messages sent recently. Please try again in a moment."
                : isId
                  ? "Maaf, layanan bantuan sedang sibuk. Silakan coba lagi sebentar."
                  : "Sorry, support is temporarily busy. Please try again shortly.",
          },
        ]);
        return;
      }
      const parsed = postResponseSchema.parse(await response.json());
      setMessages((prev) => [
        ...prev,
        {
          id: nextMsgId("a"),
          role: "assistant",
          content: parsed.data.reply,
          sources: parsed.data.sources,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: nextMsgId("e2"),
          role: "assistant",
          content: isId
            ? "Koneksi bermasalah. Silakan coba lagi."
            : "Connection issue. Please try again.",
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void sendText(input);
  }

  const hasConversation = messages.length > 1;

  return (
    <div className={css.root}>
      <div className={css.fabWrap} data-open={open ? "true" : "false"}>
        <Tooltip
          content={tooltipText}
          side="left"
          disabled={open}
          tooltipProps={{ "data-support-chat-tooltip": "" }}
        >
          <button
            ref={triggerRef}
            type="button"
            className={css.launcher}
            aria-label={launcherLabel}
            aria-expanded={open}
            aria-controls="kisalora-support-chat"
            data-support-chat-launcher=""
            onClick={() => setOpen((value) => !value)}
          >
            <Icon name="chat" size={21} />
          </button>
        </Tooltip>
      </div>

      {open && (
        <section
          id="kisalora-support-chat"
          className={css.panel}
          role="dialog"
          aria-modal="false"
          aria-label={isId ? "Chat dukungan Kisalora" : "Kisalora support chat"}
        >
          <header className={css.header}>
            <div className={css.headerIdentity}>
              <span className={css.avatar} aria-hidden="true">
                <Image src={emblem} alt="" width={28} height={28} className={css.avatarLogo} />
              </span>
              <div className={css.headerTitle}>
                <strong>{isId ? "Bantuan Kisalora" : "Kisalora Support"}</strong>
                <small>{isId ? "Panduan resmi & bantuan cepat" : "Official guides & quick help"}</small>
              </div>
            </div>
            <div className={css.headerActions}>
              {hasConversation && (
                <Tooltip content={isId ? "Mulai percakapan baru" : "Start new conversation"} side="bottom">
                  <button
                    type="button"
                    className={css.closeBtn}
                    aria-label={isId ? "Mulai percakapan baru" : "Start new conversation"}
                    disabled={busy}
                    onClick={() => void resetChat()}
                  >
                    <Icon name="refresh" size={15} />
                  </button>
                </Tooltip>
              )}
              <Tooltip content={isId ? "Tutup bantuan" : "Close support chat"} side="bottom">
                <button
                  type="button"
                  className={css.closeBtn}
                  aria-label={isId ? "Tutup bantuan" : "Close support chat"}
                  onClick={() => {
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                >
                  <Icon name="close" size={16} />
                </button>
              </Tooltip>
            </div>
          </header>

          <div className={css.messages} aria-live="polite">
            {loadingHistory ? (
              <ChatThreadSkeleton label={isId ? "Memuat riwayat percakapan…" : "Loading conversation history…"} messages={2} />
            ) : messages.map((msg) => (
              <div
                key={msg.id}
                className={`${css.bubble} ${msg.role === "user" ? css.user : css.assistant}`}
              >
                <SupportChatMessage content={msg.content} role={msg.role} />
                {msg.sources && msg.sources.length > 0 && (
                  <div className={css.sources}>
                    {msg.sources.map((src, i) =>
                      src.href ? (
                        <Link key={`${src.title}-${i}`} href={src.href} className={css.sourceLink}>
                          <span>{src.title}</span>
                          <span aria-hidden="true">↗</span>
                        </Link>
                      ) : null,
                    )}
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <div className={`${css.bubble} ${css.assistant} ${css.typing}`}>
                <span className={css.typingDots} aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span>{isId ? "Mencari jawaban..." : "Looking up an answer..."}</span>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {!hasConversation && (
            <div className={css.suggestions}>
              <p className={css.suggestionsLabel}>
                {isId ? "Topik populer" : "Popular topics"}
              </p>
              <div className={css.chips}>
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className={css.chip}
                    disabled={busy}
                    onClick={() => void sendText(prompt)}
                  >
                    <span>{prompt}</span>
                    <span className={css.chipArrow} aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <form className={css.form} onSubmit={handleSubmit}>
            <div className={css.composer}>
              <input
                ref={inputRef}
                type="text"
                className={css.input}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={500}
                placeholder={isId ? "Tanya tentang Kisalora..." : "Ask about Kisalora..."}
                aria-label={isId ? "Pesan bantuan" : "Support message"}
                disabled={busy}
              />
              <Tooltip content={isId ? "Kirim pesan" : "Send message"} side="top">
                <button
                  type="submit"
                  className={css.sendBtn}
                  disabled={busy || !input.trim()}
                  aria-label={isId ? "Kirim pesan" : "Send message"}
                >
                  <Icon name="arrowUp" size={16} />
                </button>
              </Tooltip>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
