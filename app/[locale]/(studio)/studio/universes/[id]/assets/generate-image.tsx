"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { continuityWarning } from "@/modules/story/production";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import dialogs from "@/app/dialog.module.css";
import type messages from "@/messages/en.json";
import { notifyError } from "@/lib/ui/toast";
import { requestError } from "../../../studio-actions";
import { WorkspaceDialog } from "@/app/workspace-dialog";

const quoteResponse = z.object({ data: z.object({
  quoteId: z.uuid(), expiresAt: z.string(), creditAmount: z.number(),
  availableCredits: z.number(), canGenerate: z.boolean(),
  warnings: z.array(continuityWarning), prompt: z.string(), modelCode: z.string(),
}) });

type Quote = z.infer<typeof quoteResponse>["data"];

export type GeneratorOptions = {
  copy: typeof messages.generation;
  images: { id: string; title: string }[];
  jobsPath: string;
  provider: "mock" | "fal";
  universeId: string;
  premiumAvailable?: boolean;
  shotId?: string;
  initialReference?: string;
  line?: { text: string; spokenLanguage: string };
  initialPrompt?: string;
};
export function GenerateImage({ copy, images, jobsPath, provider, universeId, premiumAvailable = false, shotId, initialReference = "", line, initialPrompt }: GeneratorOptions) {
  const studio = useTranslations("production");
  const router = useRouter();
  const t = useTranslations("dialogs");
  const quoteDialog = useRef<HTMLDialogElement>(null);
  const [quote, setQuote] = useState<(Quote & { key: string }) | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState(line?.text ?? initialPrompt ?? "");
  const [reference, setReference] = useState(initialReference);
  const [kind, setKind] = useState<"image" | "video" | "audio">(line ? "audio" : "image");
  const [premium, setPremium] = useState(false);
  const [duration, setDuration] = useState<5 | 10>(5);
  const [language, setLanguage] = useState<"en" | "id">(line?.spokenLanguage.toLowerCase().startsWith("id") ? "id" : "en");
  const [providerConsent, setProviderConsent] = useState(false);
  const needsAcknowledgment = quote?.warnings.some((warning) => !warning.acknowledged);

  useEffect(() => {
    const dialog = quoteDialog.current;
    if (quote && dialog && !dialog.open) dialog.showModal();
  }, [quote]);

  function resetQuote() {
    setQuote(null);
    setAcknowledged(false);
    setQuoteError("");
  }

  async function estimate(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    resetQuote();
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
        notifyError(copy.failed);
        return;
      }
      const { data } = quoteResponse.parse(await response.json());
      setQuote({ ...data, key: crypto.randomUUID() });
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    if (!quote?.canGenerate || busy || (needsAcknowledgment && !acknowledged)) return;
    setBusy(true);
    setQuoteError("");
    try {
      const response = await fetch("/api/v1/generation/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": quote.key },
        body: JSON.stringify({ quoteId: quote.quoteId, acknowledgedWarningIds: acknowledged ? quote.warnings.map(({ id }) => id) : [] }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        if (code === "QUOTE_EXPIRED") {
          setQuoteError(copy.expired);
          setQuote(null);
        } else if (code === "JOB_LIMIT_REACHED") {
          setQuoteError(copy.jobLimit);
        } else if (code === "INSUFFICIENT_CREDITS") {
          setQuoteError(copy.insufficient);
        } else if (code === "STORAGE_QUOTA_EXCEEDED") {
          setQuoteError(copy.storageLimit);
        } else {
          setQuoteError(copy.failed);
        }
        return;
      }
      quoteDialog.current?.close();
      if (!shotId) router.push(jobsPath);
      router.refresh();
    } catch {
      setQuoteError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.panel} ${styles.section}`}>
      <h2 className={styles.cardTitle}>{line ? studio("voiceGenerate") : shotId ? studio("production") : copy.title}</h2>
      <p className={styles.cardText}>{copy.simulation}</p>
      <form className={styles.form} onSubmit={estimate}>
        <label><FieldCaption required>{copy.output}</FieldCaption>
          <select disabled={busy || !!line} required value={kind} onChange={(event) => {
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
        {kind === "audio" && <p className={styles.cardText}>{studio("voiceHelp")}</p>}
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
        </div>
        {busy && !quote && <p role="status">{copy.working}</p>}
      </form>
      <WorkspaceDialog ref={quoteDialog} title={copy.confirm} busy={busy} onClose={resetQuote}>
        {quote && (
          <>
            <dl className={dialogs.stats}>
              <div><dt>{copy.cost}</dt><dd>{quote.creditAmount}</dd></div>
              <div><dt>{copy.available}</dt><dd>{quote.availableCredits}</dd></div>
              <div><dt>{studio("quote")}</dt><dd>{quote.modelCode}</dd></div>
              {quote.canGenerate && <div><dt>{studio("afterCost")}</dt><dd>{quote.availableCredits - quote.creditAmount}</dd></div>}
            </dl>
            <details><summary>{studio("prompt")}</summary><p style={{ whiteSpace: "pre-wrap" }}>{quote.prompt}</p></details>
            {!quote.canGenerate && <p className={dialogs.error}>{copy.insufficient}</p>}
            {quote.warnings.length > 0 && <ul className={dialogs.warnings}>
              {quote.warnings.map(({ id, code, before, after }) => <li key={id}>
                {code === "archivedMedia" || code === "staleProp" ? studio(code) : copy.warnings[code]} {before && after ? `${before} → ${after}` : ""}
              </li>)}
            </ul>}
            {needsAcknowledgment && <label className={dialogs.check}>
              <input type="checkbox" checked={acknowledged} disabled={busy} onChange={(event) => setAcknowledged(event.target.checked)} />
              <FieldCaption required>{copy.acknowledge}</FieldCaption>
            </label>}
          </>
        )}
        {quoteError && <p className={dialogs.error} role="alert">{quoteError}</p>}
        <div className={dialogs.actions}>
          <button autoFocus className={styles.secondary} disabled={busy} type="button" onClick={() => quoteDialog.current?.close()}>
            {t("cancel")}
          </button>
          <button className={styles.primary} disabled={busy || !quote?.canGenerate || (needsAcknowledgment && !acknowledged)}
            type="button" onClick={generate}>
            {busy ? copy.working : copy.confirm}
          </button>
        </div>
      </WorkspaceDialog>
    </section>
  );
}
