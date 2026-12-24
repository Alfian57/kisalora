"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import css from "./support-chat-widget.module.css";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Array<{ title: string; href?: string }>;
};

const responseSchema = z.object({
  data: z.object({
    reply: z.string(),
    sources: z.array(
      z.object({
        title: z.string(),
        href: z.string().optional(),
      }),
    ),
  }),
});

export function SupportChatWidget({ locale }: { locale: string }) {
  const isId = locale === "id";
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: "welcome",
      role: "assistant",
      content: isId
        ? "Halo! Saya asisten dukungan Kisalora. Tanyakan seputar paket, kredit AI, voucher KISALORA10, pilihan model, avatar, atau integrasi MCP."
        : "Hello! I'm the Kisalora support assistant. Ask about plans, AI credits, the KISALORA10 voucher, model options, avatars, or MCP setup.",
    },
  ]);

  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const msgSeqRef = useRef(0);
  const nextMsgId = (prefix: string) => {
    msgSeqRef.current += 1;
    return `${prefix}-${msgSeqRef.current}`;
  };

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

  const quickPrompts = isId
    ? ["Apa voucher diskon yang aktif?", "Bagaimana cara hubungkan MCP?", "Paket & kredit AI apa saja?"]
    : ["What discount vouchers exist?", "How do I connect MCP?", "Which AI models & plans exist?"];

  async function sendText(rawText: string) {
    const content = rawText.trim();
    if (!content || busy) return;

    const userMsg: ChatMessage = { id: nextMsgId("u"), role: "user", content };
    const nextHistory = [...messages, userMsg].slice(-10);
    setMessages(nextHistory);
    setInput("");
    setBusy(true);

    try {
      const response = await fetch("/api/v1/support/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locale: isId ? "id" : "en",
          messages: nextHistory
            .filter((m) => m.id !== "welcome")
            .map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      if (!response.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: nextMsgId("e1"),
            role: "assistant",
            content:
              response.status === 429
                ? isId
                  ? "Terlalu banyak pertanyaan dalam waktu singkat. Coba lagi beberapa menit."
                  : "Too many messages sent recently. Please try again in a few minutes."
                : isId
                  ? "Maaf, layanan bantuan sedang sibuk. Silakan coba lagi sebentar."
                  : "Sorry, support is temporarily busy. Please try again shortly.",
          },
        ]);
        return;
      }
      const parsed = responseSchema.parse(await response.json());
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

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={css.launcher}
        aria-expanded={open}
        aria-controls="kisalora-support-chat"
        data-support-chat-launcher=""
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="info" size={16} />
        <span>{isId ? "Bantuan" : "Support"}</span>
      </button>

      {open && (
        <section
          id="kisalora-support-chat"
          className={css.panel}
          role="dialog"
          aria-modal="false"
          aria-label={isId ? "Chat dukungan Kisalora" : "Kisalora support chat"}
        >
          <header className={css.header}>
            <div className={css.headerTitle}>
              <strong>{isId ? "Bantuan Kisalora" : "Kisalora Support"}</strong>
              <small>{isId ? "Jawaban berbasis panduan publik" : "Grounded in public guides"}</small>
            </div>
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
          </header>

          <div className={css.messages} aria-live="polite">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`${css.bubble} ${msg.role === "user" ? css.user : css.assistant}`}
              >
                <div>{msg.content}</div>
                {msg.sources && msg.sources.length > 0 && (
                  <div className={css.sources}>
                    {msg.sources.map((src, i) =>
                      src.href ? (
                        <Link key={`${src.title}-${i}`} href={src.href} className={css.sourceLink}>
                          {src.title}
                        </Link>
                      ) : null,
                    )}
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <div className={`${css.bubble} ${css.assistant}`}>
                {isId ? "Mencari jawaban..." : "Looking up an answer..."}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {messages.length <= 2 && (
            <div className={css.chips}>
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className={css.chip}
                  disabled={busy}
                  onClick={() => void sendText(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}

          <form className={css.form} onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              type="text"
              className={css.input}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={800}
              placeholder={isId ? "Tulis pertanyaan Anda..." : "Ask a question..."}
              aria-label={isId ? "Pesan bantuan" : "Support message"}
              disabled={busy}
            />
            <button type="submit" className={css.sendBtn} disabled={busy || !input.trim()}>
              {isId ? "Kirim" : "Send"}
            </button>
          </form>
        </section>
      )}
    </>
  );
}
