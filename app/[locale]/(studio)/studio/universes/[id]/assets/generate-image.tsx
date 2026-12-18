"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { requestError } from "../../../studio-actions";

const quoteResponse = z.object({ data: z.object({
  quoteId: z.uuid(), expiresAt: z.string(), creditAmount: z.number(),
  availableCredits: z.number(), canGenerate: z.boolean(),
}) });

type Quote = z.infer<typeof quoteResponse>["data"];

export function GenerateImage({ copy, images, jobsPath, provider, universeId }: {
  copy: typeof messages.generation;
  images: { id: string; title: string }[];
  jobsPath: string;
  provider: "mock" | "fal";
  universeId: string;
}) {
  const router = useRouter();
  const [quote, setQuote] = useState<(Quote & { key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [reference, setReference] = useState("");
  const [kind, setKind] = useState<"image" | "video" | "audio">("image");
  const [duration, setDuration] = useState<5 | 10>(5);
  const [language, setLanguage] = useState<"en" | "id">("en");
  const [providerConsent, setProviderConsent] = useState(false);

  async function estimate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setQuote(null);
    try {
      const response = await fetch("/api/v1/generation/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          universeId,
          kind,
          ...(provider === "fal" && providerConsent ? { providerProcessingAccepted: true } : {}),
          parameters: kind === "audio" ? { text: prompt, language } : { prompt },
          modelCode: kind === "audio" ? (language === "id" ? "voice-id" : "voice-en")
            : kind === "video" ? (duration === 10 ? "video-10s" : "video-5s")
              : reference ? "image-reference" : "image-draft",
          referenceVersionIds: reference && (kind === "image" || kind === "video") ? [reference] : [],
        }),
      });
      if (!response.ok) {
        setError(copy.failed);
        return;
      }
      const { data } = quoteResponse.parse(await response.json());
      setQuote({ ...data, key: crypto.randomUUID() });
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    if (!quote) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/generation/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": quote.key },
        body: JSON.stringify({ quoteId: quote.quoteId }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        if (code === "QUOTE_EXPIRED") {
          setError(copy.expired);
          setQuote(null);
        } else if (code === "JOB_LIMIT_REACHED") {
          setError(copy.jobLimit);
        } else if (code === "INSUFFICIENT_CREDITS") {
          setError(copy.insufficient);
        } else if (code === "STORAGE_QUOTA_EXCEEDED") {
          setError(copy.storageLimit);
        } else {
          setError(copy.failed);
        }
        return;
      }
      router.push(jobsPath);
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.panel} ${styles.section}`}>
      <h2 className={styles.cardTitle}>{copy.title}</h2>
      <p className={styles.cardText}>{copy.simulation}</p>
      <form className={styles.form} onSubmit={estimate}>
        <label>{copy.output}
          <select disabled={busy} value={kind} onChange={(event) => {
            setQuote(null);
            setReference("");
            setKind(event.target.value as "image" | "video" | "audio");
          }}>
            <option value="image">{copy.image}</option>
            <option value="video">{copy.video}</option>
            <option value="audio">{copy.voice}</option>
          </select>
        </label>
        {kind === "video" && (
          <label>{copy.duration}
            <select disabled={busy} value={duration} onChange={(event) => {
              setQuote(null);
              setDuration(Number(event.target.value) as 5 | 10);
            }}>
              <option value={5}>5 {copy.seconds}</option>
              <option value={10}>10 {copy.seconds}</option>
            </select>
          </label>
        )}
        {kind === "audio" && (
          <label>{copy.language}
            <select disabled={busy} value={language} onChange={(event) => {
              setQuote(null);
              setLanguage(event.target.value as "en" | "id");
            }}>
              <option value="en">{copy.english}</option>
              <option value="id">{copy.indonesian}</option>
            </select>
          </label>
        )}
        <label>{kind === "audio" ? copy.voiceText : copy.prompt}
          <textarea disabled={busy} required maxLength={kind === "audio" ? 4000 : 2000} value={prompt} onChange={(event) => {
            setQuote(null);
            setPrompt(event.target.value);
          }} />
        </label>
        {(kind === "video" || kind === "image" && images.length > 0) && (
          <label>{copy.reference}
            <select disabled={busy} required={kind === "video"} value={reference} onChange={(event) => {
              setQuote(null);
              setReference(event.target.value);
            }}>
              {kind === "image" && <option value="">{copy.draft}</option>}
              {images.map((image) => <option key={image.id} value={image.id}>{image.title}</option>)}
            </select>
          </label>
        )}
        {provider === "fal" && (
          <label className={styles.checkRow}>
            <input checked={providerConsent} disabled={busy} required type="checkbox" onChange={(event) => {
              setQuote(null);
              setProviderConsent(event.target.checked);
            }} />
            {copy.providerConsent}
          </label>
        )}
        <div className={styles.actions}>
          <button className={styles.secondary} disabled={busy} type="submit">{copy.estimate}</button>
          {quote && (
            <button className={styles.primary} disabled={busy || !quote.canGenerate} type="button" onClick={generate}>
              {copy.confirm}
            </button>
          )}
        </div>
        {quote && (
          <div role="status">
            <dl>
              <dt>{copy.cost}</dt><dd>{quote.creditAmount}</dd>
              <dt>{copy.available}</dt><dd>{quote.availableCredits}</dd>
            </dl>
            {!quote.canGenerate && <p>{copy.insufficient}</p>}
          </div>
        )}
        {busy && <p role="status">{copy.working}</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
      </form>
    </section>
  );
}
