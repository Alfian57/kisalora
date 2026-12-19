"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { requestError } from "../../../studio-actions";

const warningCode = z.enum(["missingLocation", "missingCharacter", "staleCharacter", "staleLocation", "locationChanged", "outfit", "props", "time", "condition"]);
const quoteResponse = z.object({ data: z.object({
  quoteId: z.uuid(), expiresAt: z.string(), creditAmount: z.number(),
  availableCredits: z.number(), canGenerate: z.boolean(),
  warnings: z.array(z.object({ id: z.string(), code: warningCode, before: z.string().optional(), after: z.string().optional(), acknowledged: z.boolean() })),
}) });

type Quote = z.infer<typeof quoteResponse>["data"];

export function GenerateImage({ copy, images, jobsPath, provider, universeId, premiumAvailable = false, shotId, initialReference = "" }: {
  copy: typeof messages.generation;
  images: { id: string; title: string }[];
  jobsPath: string;
  provider: "mock" | "fal";
  universeId: string;
  premiumAvailable?: boolean;
  shotId?: string;
  initialReference?: string;
}) {
  const router = useRouter();
  const [quote, setQuote] = useState<(Quote & { key: string }) | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [reference, setReference] = useState(initialReference);
  const [kind, setKind] = useState<"image" | "video" | "audio">("image");
  const [premium, setPremium] = useState(false);
  const [duration, setDuration] = useState<5 | 10>(5);
  const [language, setLanguage] = useState<"en" | "id">("en");
  const [providerConsent, setProviderConsent] = useState(false);

  async function estimate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setQuote(null);
    setAcknowledged(false);
    try {
      const response = await fetch("/api/v1/generation/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          universeId, shotId,
          kind,
          ...(provider === "fal" && providerConsent ? { providerProcessingAccepted: true } : {}),
          parameters: kind === "audio" ? { text: prompt, language } : { prompt },
          modelCode: kind === "audio" ? (language === "id" ? "voice-id" : "voice-en")
            : kind === "video" ? (premium ? `video-premium-${duration}s` : `video-${duration}s`)
              : premium ? "image-premium" : reference ? "image-reference" : "image-draft",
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
        body: JSON.stringify({ quoteId: quote.quoteId, acknowledgedWarningIds: acknowledged ? quote.warnings.map(({ id }) => id) : [] }),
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
        <label><FieldCaption required>{copy.output}</FieldCaption>
          <select disabled={busy} required value={kind} onChange={(event) => {
            setQuote(null);
            setReference(initialReference);
            setPremium(false);
            setKind(event.target.value as "image" | "video" | "audio");
          }}>
            <option value="image">{copy.image}</option>
            <option value="video">{copy.video}</option>
            <option value="audio">{copy.voice}</option>
          </select>
        </label>
        {kind === "video" && (
          <label><FieldCaption required>{copy.duration}</FieldCaption>
            <select disabled={busy} required value={duration} onChange={(event) => {
              setQuote(null);
              setDuration(Number(event.target.value) as 5 | 10);
            }}>
              <option value={5}>5 {copy.seconds}</option>
              <option value={10}>10 {copy.seconds}</option>
            </select>
          </label>
        )}
        {premiumAvailable && images.length > 0 && kind !== "audio" && <label className={styles.checkRow}>
          <input type="checkbox" checked={premium} disabled={busy} onChange={(event) => {
            setQuote(null);
            setPremium(event.target.checked);
          }} /><FieldCaption>{copy.premium}</FieldCaption>
        </label>}
        {kind === "audio" && (
          <label><FieldCaption required>{copy.language}</FieldCaption>
            <select disabled={busy} required value={language} onChange={(event) => {
              setQuote(null);
              setLanguage(event.target.value as "en" | "id");
            }}>
              <option value="en">{copy.english}</option>
              <option value="id">{copy.indonesian}</option>
            </select>
          </label>
        )}
        <label><FieldCaption required>{kind === "audio" ? copy.voiceText : copy.prompt}</FieldCaption>
          <textarea disabled={busy} placeholder={kind === "audio" ? copy.voiceTextPlaceholder : copy.promptPlaceholder} required maxLength={kind === "audio" ? 4000 : 2000} value={prompt} onChange={(event) => {
            setQuote(null);
            setPrompt(event.target.value);
          }} />
        </label>
        {(kind === "video" || kind === "image" && images.length > 0) && (
          <label><FieldCaption required={kind === "video" || premium}>{copy.reference}</FieldCaption>
            <select disabled={busy} required={kind === "video" || premium} value={reference} onChange={(event) => {
              setQuote(null);
              setReference(event.target.value);
            }}>
              <option value="" disabled={kind === "video" || premium}>{kind === "image" && !premium ? copy.draft : copy.chooseReference}</option>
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
            <FieldCaption required>{copy.providerConsent}</FieldCaption>
          </label>
        )}
        <div className={styles.actions}>
          <button className={styles.secondary} disabled={busy || (kind === "video" || premium) && !reference} type="submit">{copy.estimate}</button>
          {quote && (
            <button className={styles.primary} disabled={busy || !quote.canGenerate || quote.warnings.some((warning) => !warning.acknowledged) && !acknowledged} type="button" onClick={generate}>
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
            {quote.warnings.length > 0 && <ul>
              {quote.warnings.map(({ id, code, before, after }) => <li key={id}>
                {copy.warnings[code]} {before && after ? `${before} → ${after}` : ""}
              </li>)}
            </ul>}
            {quote.warnings.some((warning) => !warning.acknowledged) && <label className={styles.checkRow}>
              <input type="checkbox" checked={acknowledged} disabled={busy} onChange={(event) => setAcknowledged(event.target.checked)} />
              <FieldCaption required>{copy.acknowledge}</FieldCaption>
            </label>}
          </div>
        )}
        {busy && <p role="status">{copy.working}</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
      </form>
    </section>
  );
}
