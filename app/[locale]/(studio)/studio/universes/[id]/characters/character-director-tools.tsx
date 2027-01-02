"use client";

import { FieldCaption } from "@/app/form-fields";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  getProviderDisplayName,
  type ActiveAiProvider,
} from "@/modules/generation/model-registry";
import type { AiCapabilityFlags } from "@/modules/generation/provider-availability";
import {
  CULTURAL_GROUNDING_CATALOG,
  type CulturalGroundingPreset,
  type NormalizedCreativeConfig,
} from "@/modules/universe/creative-config";
import prodCss from "../production.module.css";
import css from "./character-tabs.module.css";

type Props = {
  universeId: string;
  universeRevision?: number;
  creativeConfig?: NormalizedCreativeConfig;
  characterId?: string;
  characterName?: string;
  versionId: string;
  masterAssetId?: string | null;
  videoIdAssetId?: string | null;
  editable: boolean;
  aiAllowed: boolean;
  aiCapabilities?: AiCapabilityFlags;
  provider: "mock" | "live";
  onMutated?: () => void;
};

export function CharacterDirectorTools({
  universeId,
  universeRevision = 1,
  creativeConfig,
  characterId,
  characterName = "Character",
  versionId,
  masterAssetId,
  videoIdAssetId,
  editable,
  aiAllowed,
  aiCapabilities,
  provider,
  onMutated,
}: Props) {
  const isId = useLocale() === "id";
  const imageAllowed = aiAllowed && (aiCapabilities?.image ?? true);
  const videoAllowed = aiAllowed && (aiCapabilities?.video ?? true);
  const voiceDesignAllowed = aiAllowed && (aiCapabilities?.voiceDesign ?? true);
  const router = useRouter();
  const [openTool, setOpenTool] = useState<"" | "casting" | "lineup" | "voice" | "videoId" | "variant" | "engineLock">("");
  const [busy, setBusy] = useState("");
  const [consent, setConsent] = useState(false);

  // Spoiler-free State Variant state
  const [variantName, setVariantName] = useState("");
  const [variantExcluded, setVariantExcluded] = useState("");
  const [variantNegative, setVariantNegative] = useState("");
  const [variantFromScene, setVariantFromScene] = useState("");
  const [variantToScene, setVariantToScene] = useState("");

  // Single-Engine Image Lock state
  const [lockedModelCode, setLockedModelCode] = useState<string>(
    creativeConfig?.imageEngineLock?.lockedModelCode ?? "",
  );
  const [activeImageModels, setActiveImageModels] = useState<
    Array<{ code: string; displayName: string; provider: string }>
  >([]);
  const [imageModelsLoaded, setImageModelsLoaded] = useState(false);

  useEffect(() => {
    if (openTool !== "engineLock" || imageModelsLoaded) return;
    let active = true;
    fetch(`/api/v1/ai/models?universeId=${encodeURIComponent(universeId)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: { groups?: { image?: Array<{ code: string; displayName: string; provider: string }> } } } | null) => {
        if (!active) return;
        const list = json?.data?.groups?.image ?? [];
        setActiveImageModels(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setImageModelsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [openTool, imageModelsLoaded, universeId]);
  const [colorGrainProfile, setColorGrainProfile] = useState<string>(
    creativeConfig?.imageEngineLock?.colorGrainProfile ?? "",
  );
  const [culturalPreset, setCulturalPreset] = useState<CulturalGroundingPreset>(
    creativeConfig?.culturalGroundingPreset ?? "none",
  );
  const [culturalCustom, setCulturalCustom] = useState<string>(
    creativeConfig?.culturalGroundingCustom ?? "",
  );
  const [lexiconText, setLexiconText] = useState<string>(
    (creativeConfig?.pronunciationLexicon ?? []).map((e) => `${e.term} = ${e.phonetic}`).join("\n"),
  );

  // Casting funnel state
  const [archetypeNotes, setArchetypeNotes] = useState("");
  const [wardrobeHint, setWardrobeHint] = useState("");

  // Supporting lineup state
  const [groupName, setGroupName] = useState("");
  const [membersText, setMembersText] = useState("");

  // Persona voice design state (No voice cloning per owner decision A3)
  const [vibePrompt, setVibePrompt] = useState("");
  const [designedJobSummary, setDesignedJobSummary] = useState("");
  const [designedJobId, setDesignedJobId] = useState<string | null>(null);
  const [designedJobStatus, setDesignedJobStatus] = useState<string>("");
  const [designedAssetId, setDesignedAssetId] = useState<string | null>(null);
  const [designedVoiceId, setDesignedVoiceId] = useState<string | null>(null);

  useEffect(() => {
    if (!designedJobId) return;
    let active = true;
    async function pollDesignedVoice() {
      try {
        const res = await fetch(`/api/v1/generation/jobs/${encodeURIComponent(designedJobId!)}`, { cache: "no-store" });
        if (!res.ok || !active) return;
        const json = (await res.json()) as {
          data?: {
            status?: string;
            assetId?: string | null;
            generatedVoiceId?: string | null;
            result?: { generatedVoiceId?: string | null } | null;
          };
        };
        const status = json.data?.status ?? "";
        if (!active) return;
        setDesignedJobStatus(status);
        if (json.data?.assetId) setDesignedAssetId(json.data.assetId);
        const voiceId = json.data?.generatedVoiceId ?? json.data?.result?.generatedVoiceId ?? null;
        if (voiceId) {
          setDesignedVoiceId(voiceId);
        }
        if (["COMPLETED", "FAILED", "CANCELLED", "RECONCILIATION"].includes(status)) {
          window.clearInterval(timer);
        }
      } catch {
        // Retry until terminal
      }
    }
    const timer = window.setInterval(() => void pollDesignedVoice(), 2000);
    void pollDesignedVoice();
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [designedJobId]);

  const isMasterAnchor = Boolean(
    masterAssetId && creativeConfig?.masterStyleAssetId === masterAssetId,
  );

  async function setAsMasterStyleAnchor() {
    if (!editable || !masterAssetId || !creativeConfig || busy) return;
    setBusy("anchor");
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: universeRevision,
          creativeConfig: { ...creativeConfig, masterStyleAssetId: masterAssetId },
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menetapkan Master Style Anchor." : "Failed to set Master Style Anchor.");
        return;
      }
      notifySuccess(
        isId
          ? "Master Style Anchor ditetapkan! Semua karakter & lokasi baru mewarisi gaya ini."
          : "Master Style Anchor locked! New characters & locations will inherit this style.",
      );
      onMutated?.();
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function runCastingFunnel() {
    if (!aiAllowed || !archetypeNotes.trim() || busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Setujui pemrosesan AI terlebih dahulu." : "Accept AI provider consent first.");
      return;
    }
    setBusy("casting");
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/casting-funnel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          mode: "face_funnel",
          characterName,
          archetypeNotes: archetypeNotes.trim(),
          ...(wardrobeHint.trim() ? { wardrobeHint: wardrobeHint.trim() } : {}),
          organicRealism: true,
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = err?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider gambar AI sedang dinonaktifkan sementara." : "Image AI providers are temporarily unavailable.")
            : (isId ? "Gagal membuat 4-Face Casting Funnel." : "Failed to queue 4-Face Casting Funnel."),
        );
        return;
      }
      const json = (await res.json().catch(() => null)) as { data?: { creditsReserved?: number } } | null;
      const cr = json?.data?.creditsReserved;
      notifySuccess(
        isId
          ? `4-Face Casting Funnel${typeof cr === "number" ? ` (${cr} cr)` : ""} masuk antrean — 4 wajah akan di-slice otomatis (0 cr).`
          : `4-Face Casting Funnel${typeof cr === "number" ? ` (${cr} cr)` : ""} queued — 4 faces will auto-slice (0 cr).`,
      );
      setOpenTool("");
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function runSupportingLineup() {
    if (!aiAllowed || !groupName.trim() || busy) return;
    const members = membersText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 6)
      .map((line, i) => {
        const [namePart, rolePart] = line.split(/[:\-—]/);
        return {
          name: (namePart?.trim() || `Extra ${i + 1}`).slice(0, 60),
          role: (rolePart?.trim() || "Supporting cast member").slice(0, 160),
        };
      });
    if (members.length < 2) {
      notifyError(isId ? "Masukkan minimal 2 karakter (1 per baris)." : "Enter at least 2 members (1 per line).");
      return;
    }
    if (provider === "live" && !consent) {
      notifyError(isId ? "Setujui pemrosesan AI terlebih dahulu." : "Accept AI provider consent first.");
      return;
    }
    setBusy("lineup");
    try {
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}/casting-funnel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          mode: "supporting_lineup",
          groupName: groupName.trim(),
          members,
          ...(masterAssetId ? { leaderReferenceAssetId: masterAssetId } : {}),
          organicRealism: true,
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = err?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider gambar AI sedang dinonaktifkan sementara." : "Image AI providers are temporarily unavailable.")
            : (isId ? "Gagal membuat Supporting Cast Lineup." : "Failed to queue Supporting Cast Lineup."),
        );
        return;
      }
      const json = (await res.json().catch(() => null)) as { data?: { creditsReserved?: number } } | null;
      const cr = json?.data?.creditsReserved;
      notifySuccess(
        isId
          ? `Supporting Cast Lineup${typeof cr === "number" ? ` (${cr} cr)` : ""} masuk antrean!`
          : `Supporting Cast Lineup${typeof cr === "number" ? ` (${cr} cr)` : ""} queued!`,
      );
      setOpenTool("");
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function designPersonaVoice() {
    if (!aiAllowed || !characterId || busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Setujui pemrosesan AI terlebih dahulu." : "Accept AI provider consent first.");
      return;
    }
    setBusy("voice");
    try {
      const res = await fetch(`/api/v1/characters/${encodeURIComponent(characterId)}/design-voice`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          action: "design",
          ...(vibePrompt.trim() ? { customVibe: vibePrompt.trim() } : {}),
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = err?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider audio AI sedang dinonaktifkan sementara." : "Audio AI provider is temporarily disabled.")
            : (isId ? "Gagal merancang suara berbasis persona." : "Failed to design persona voice."),
        );
        return;
      }
      const json = (await res.json()) as {
        data?: { jobId?: string; status?: string; voiceDescription?: string; creditsReserved?: number };
      };
      setDesignedAssetId(null);
      setDesignedVoiceId(null);
      setDesignedJobStatus(json.data?.status ?? "QUEUED");
      if (json.data?.jobId) setDesignedJobId(json.data.jobId);
      setDesignedJobSummary(
        json.data?.voiceDescription
          ? `${isId ? "Antrean Desain Suara" : "Voice Design Queued"} (${json.data.creditsReserved ?? 0} cr): ${json.data.voiceDescription}`
          : (isId ? "Antrean Desain Suara dimulai!" : "Voice Design job queued!"),
      );
      notifySuccess(
        isId ? "Desain suara berbasis persona masuk antrean!" : "Persona voice design queued!",
      );
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function bindVoice(generatedVoiceId: string, sampleAssetId?: string | null) {
    if (!characterId || busy) return;
    setBusy(`bind:${generatedVoiceId}`);
    try {
      const res = await fetch(`/api/v1/characters/${encodeURIComponent(characterId)}/design-voice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bind",
          providerVoiceId: generatedVoiceId,
          ...(sampleAssetId ? { sampleAssetId } : {}),
          vibeNotes: vibePrompt.trim() || `${characterName} persona voice`,
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal mengikat profil suara." : "Failed to bind voice profile.");
        return;
      }
      notifySuccess(isId ? "Suara persona dikunci ke karakter!" : "Persona voice locked onto character!");
      setOpenTool("");
      onMutated?.();
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function generateVideoId() {
    if (!aiAllowed || busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Setujui pemrosesan AI terlebih dahulu." : "Accept AI provider consent first.");
      return;
    }
    setBusy("videoId");
    try {
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(versionId)}/video-id`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          durationSeconds: 5,
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        const code = err?.error?.code;
        notifyError(
          code === "PROVIDER_DISABLED" || code === "MODEL_DISABLED"
            ? (isId ? "Provider video AI sedang dinonaktifkan sementara." : "Video AI providers are temporarily unavailable.")
            : (isId ? "Gagal membuat Character Video ID." : "Failed to queue Character Video ID."),
        );
        return;
      }
      notifySuccess(
        isId
          ? "Character Video ID 2-Panel masuk antrean! Siap dipakai sebagai referensi video HappyWan."
          : "2-Panel Character Video ID queued! Ready as a HappyWan video reference.",
      );
      setOpenTool("");
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function saveImageEngineLock() {
    if (!editable || !creativeConfig || busy) return;
    setBusy("engineLock");
    try {
      const enabled = Boolean(lockedModelCode);
      const matchedModel = activeImageModels.find((m) => m.code === lockedModelCode);
      const candidateProvider = matchedModel?.provider ?? creativeConfig?.imageEngineLock?.lockedProvider ?? null;
      const lockedProvider: ActiveAiProvider | null =
        enabled && (candidateProvider === "vertex" || candidateProvider === "alibaba" || candidateProvider === "nexabot" || candidateProvider === "elevenlabs")
          ? candidateProvider
          : null;
      const parsedLexicon = lexiconText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [term, ...rest] = line.split("=");
          return { term: (term ?? "").trim().slice(0, 80), phonetic: rest.join("=").trim().slice(0, 120) };
        })
        .filter((e) => e.term.length > 0 && e.phonetic.length > 0)
        .slice(0, 64);
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: universeRevision,
          creativeConfig: {
            ...creativeConfig,
            culturalGroundingPreset: culturalPreset,
            culturalGroundingCustom: culturalCustom.trim(),
            pronunciationLexicon: parsedLexicon,
            imageEngineLock: {
              enabled,
              lockedModelCode: lockedModelCode || null,
              lockedProvider,
              enforceOnScene: true,
              colorGrainProfile: colorGrainProfile.trim(),
            },
          },
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal menyimpan Kunci Engine Gambar." : "Failed to save Image Engine Lock.");
        return;
      }
      notifySuccess(
        enabled
          ? (isId ? `Kunci Engine Gambar aktif (${lockedModelCode})!` : `Image Engine Lock active (${lockedModelCode})!`)
          : (isId ? "Kunci Engine Gambar dinonaktifkan." : "Image Engine Lock cleared."),
      );
      setOpenTool("");
      onMutated?.();
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function generateSpoilerFreeVariant() {
    if (!aiAllowed || !variantName.trim() || busy) return;
    if (provider === "live" && !consent) {
      notifyError(isId ? "Setujui pemrosesan AI terlebih dahulu." : "Accept AI provider consent first.");
      return;
    }
    setBusy("variant");
    try {
      const excluded = variantExcluded.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      const res = await fetch(`/api/v1/character-versions/${encodeURIComponent(versionId)}/face-only`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          action: "generate_variant",
          variantName: variantName.trim(),
          excludedAccessories: excluded,
          ...(variantNegative.trim() ? { negativeLockText: variantNegative.trim() } : {}),
          ...(variantFromScene ? { fromScenePosition: Number(variantFromScene) } : {}),
          ...(variantToScene ? { toScenePosition: Number(variantToScene) } : {}),
          ...(provider === "live" ? { providerProcessingAccepted: true } : {}),
        }),
      });
      if (!res.ok) {
        notifyError(isId ? "Gagal membuat Varian State Anti-Spoiler." : "Failed to queue Spoiler-Free State Variant.");
        return;
      }
      notifySuccess(
        isId
          ? `Varian "${variantName.trim()}" (1-Pass dari Base Layer) masuk antrean!`
          : `State Variant "${variantName.trim()}" (1-Pass from Base Layer) queued!`,
      );
      setOpenTool("");
      onMutated?.();
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  if (!editable) return null;

  return (
    <section className={css.directorSection}>
      <div className={css.directorHead}>
        <strong className={css.directorTitle}>
          {isId ? "Director Pro Tools (Kontinuitas Film Panjang)" : "Director Pro Tools (Long-Form Continuity)"}
        </strong>
        <div className={css.directorBtns}>
          {masterAssetId && (
            <button
              type="button"
              className={prodCss.tab}
              aria-pressed={isMasterAnchor}
              disabled={Boolean(busy) || isMasterAnchor}
              onClick={() => void setAsMasterStyleAnchor()}
            >
              <Icon name="sparkles" size={13} />
              {isMasterAnchor
                ? (isId ? "Master Style Anchor Aktif" : "Active Master Style Anchor")
                : (isId ? "Jadikan Master Style Anchor" : "Set as Master Style Anchor")}
            </button>
          )}
          {creativeConfig && (
            <button type="button" className={prodCss.tab} onClick={() => setOpenTool(openTool === "engineLock" ? "" : "engineLock")}>
              <Icon name="lock" size={13} />
              {creativeConfig.imageEngineLock?.enabled
                ? (isId ? `Engine Lock: ${creativeConfig.imageEngineLock.lockedModelCode}` : `Engine Lock: ${creativeConfig.imageEngineLock.lockedModelCode}`)
                : (isId ? "Kunci Engine Gambar" : "Image Engine Lock")}
            </button>
          )}
          {aiAllowed && (
            <>
              {imageAllowed && (
                <>
                  <button type="button" className={prodCss.btn} onClick={() => setOpenTool(openTool === "variant" ? "" : "variant")}>
                    {isId ? "Varian State (Anti-Spoiler)" : "State Variant (Anti-Spoiler)"}
                  </button>
                  <button type="button" className={prodCss.btn} onClick={() => setOpenTool(openTool === "casting" ? "" : "casting")}>
                    {isId ? "4-Face Casting" : "4-Face Casting"}
                  </button>
                  <button type="button" className={prodCss.btn} onClick={() => setOpenTool(openTool === "lineup" ? "" : "lineup")}>
                    {isId ? "Supporting Lineup" : "Supporting Lineup"}
                  </button>
                </>
              )}
              {characterId && voiceDesignAllowed && (
                <button type="button" className={prodCss.btn} onClick={() => setOpenTool(openTool === "voice" ? "" : "voice")}>
                  {isId ? "Persona Voice Design" : "Persona Voice Design"}
                </button>
              )}
              {videoAllowed && (
                <button type="button" className={prodCss.btn} onClick={() => setOpenTool(openTool === "videoId" ? "" : "videoId")}>
                  {videoIdAssetId
                    ? (isId ? "Regenerasi Video ID" : "Regenerate Video ID")
                    : (isId ? "Character Video ID" : "Character Video ID")}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {openTool && provider === "live" && (
        <label className={css.sheetCheckbox}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{isId ? "Setuju pemrosesan AI eksternal (ElevenLabs / Vertex AI / Alibaba / NexaBot)." : "Accept external AI processing (ElevenLabs / Vertex AI / Alibaba / NexaBot)."}</span>
        </label>
      )}

      {openTool === "engineLock" && (
        <div className={css.directorBody}>
          <small className={css.directorHint}>
            {isId
              ? "Kunci seluruh universe pada 1 engine gambar agar warna, grain, dan tekstur karakter/adegan tidak bergeser antar-shot."
              : "Lock this universe to ONE image engine so color, grain, and character textures never drift between shots."}
          </small>
          <label className="studioField">
            <FieldCaption>{isId ? "Model Gambar Terkunci" : "Locked Image Model"}</FieldCaption>
            <select value={lockedModelCode} onChange={(e) => setLockedModelCode(e.target.value)}>
              <option value="">{isId ? "Tidak dikunci (bebas)" : "Unlocked (any model)"}</option>
              {lockedModelCode && imageModelsLoaded && !activeImageModels.some((m) => m.code === lockedModelCode) && (
                <option value={lockedModelCode}>
                  {`${lockedModelCode} (${isId ? "Provider Nonaktif" : "Provider Off"})`}
                </option>
              )}
              {activeImageModels.map((model) => (
                <option key={model.code} value={model.code}>
                  {`${model.displayName} (${getProviderDisplayName(model.provider, { short: true })})`}
                </option>
              ))}
            </select>
          </label>
          {lockedModelCode && imageModelsLoaded && !activeImageModels.some((m) => m.code === lockedModelCode) && (
            <small className={css.directorHint} role="status">
              {isId
                ? "Model yang sebelumnya dikunci sedang nonaktif karena provider-nya dimatikan Admin. Anda dapat memilih model aktif lain atau membebaskan kunci."
                : "The previously locked model is unavailable because its provider is disabled by Admin. Choose another active model or clear the lock."}
            </small>
          )}
          <label className="studioField">
            <FieldCaption>{isId ? "Profil Warna & Grain Film (opsional)" : "Color & Film Grain Profile (optional)"}</FieldCaption>
            <input
              value={colorGrainProfile}
              maxLength={240}
              onChange={(e) => setColorGrainProfile(e.target.value)}
              placeholder={isId ? "mis. Kodak Portra 400 grain halus, bayangan emerald hangat" : "e.g. Fine 35mm grain, warm antique highlights, deep forest shadows"}
            />
          </label>
          <label className="studioField">
            <FieldCaption>{isId ? "Latar Budaya & Regional Autentik" : "Cultural & Regional Visual Grounding"}</FieldCaption>
            <select value={culturalPreset} onChange={(e) => setCulturalPreset(e.target.value as CulturalGroundingPreset)}>
              {CULTURAL_GROUNDING_CATALOG.map((item) => (
                <option key={item.code} value={item.code}>{isId ? item.labelId : item.labelEn}</option>
              ))}
            </select>
          </label>
          {culturalPreset === "custom" && (
            <label className="studioField">
              <FieldCaption>{isId ? "Catatan Latar Budaya Kustom" : "Custom Cultural Grounding Note"}</FieldCaption>
              <input
                value={culturalCustom}
                maxLength={320}
                onChange={(e) => setCulturalCustom(e.target.value)}
                placeholder={isId ? "mis. rumah panggung kayu ulin Kalimantan, cahaya tropis lembap" : "e.g. humid tropical timber architecture, authentic local textiles"}
              />
            </label>
          )}
          <label className="studioField">
            <FieldCaption>{isId ? "Kamus Pelafalan TTS (Istilah = Fonetik, 1 per baris)" : "TTS Pronunciation Dictionary (Term = Phonetic, 1 per line)"}</FieldCaption>
            <textarea
              rows={2}
              value={lexiconText}
              onChange={(e) => setLexiconText(e.target.value)}
              placeholder={isId ? "Kaelen = KAY-len\nArdhana = Ar-dah-nah" : "Kaelen = KAY-len\nAethelgard = AY-thel-gard"}
            />
          </label>
          <div>
            <button type="button" className={prodCss.primary} disabled={Boolean(busy)} onClick={() => void saveImageEngineLock()}>
              {busy === "engineLock" ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan Kunci Engine" : "Save Engine Lock")}
            </button>
          </div>
        </div>
      )}

      {openTool === "variant" && (
        <div className={css.directorBody}>
          <small className={css.directorHint}>
            {isId
              ? "Buat varian sheet bebas spoiler dalam 1-Pass dari Master Sheet asli (mis. Babak 1 sebelum menemukan jimat/kalung)."
              : "Branch a spoiler-free State Variant sheet in 1 pass directly from Base Master Sheet (e.g. Act 1 before acquiring an artifact)."}
          </small>
          <label className="studioField">
            <FieldCaption required>{isId ? "Nama Varian" : "Variant Name"}</FieldCaption>
            <input
              required
              value={variantName}
              onChange={(e) => setVariantName(e.target.value)}
              placeholder={isId ? "mis. Babak 1 (Pra-Artefak)" : "e.g. Act 1 (Pre-Artifact)"}
            />
          </label>
          <label className="studioField">
            <FieldCaption>{isId ? "Aksesoris yang Disembunyikan / Dihapus (pisah koma)" : "Excluded Spoiler Accessories (comma-separated)"}</FieldCaption>
            <input
              value={variantExcluded}
              onChange={(e) => setVariantExcluded(e.target.value)}
              placeholder={isId ? "mis. liontin perunggu, batu bercahaya" : "e.g. bronze pendant, glowing crystal"}
            />
          </label>
          <label className="studioField">
            <FieldCaption>{isId ? "Negative Lock Tambahan" : "Explicit Negative Lock"}</FieldCaption>
            <input
              value={variantNegative}
              onChange={(e) => setVariantNegative(e.target.value)}
              placeholder={isId ? "mis. TANPA kalung di dada, kerah polos" : "e.g. NO pendant on chest, clean bare collar"}
            />
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <label className="studioField" style={{ flex: 1 }}>
              <FieldCaption>{isId ? "Dari Scene #" : "From Scene #"}</FieldCaption>
              <input type="number" min={1} max={999} value={variantFromScene} onChange={(e) => setVariantFromScene(e.target.value)} placeholder="1" />
            </label>
            <label className="studioField" style={{ flex: 1 }}>
              <FieldCaption>{isId ? "Sampai Scene #" : "To Scene #"}</FieldCaption>
              <input type="number" min={1} max={999} value={variantToScene} onChange={(e) => setVariantToScene(e.target.value)} placeholder="2" />
            </label>
          </div>
          <div>
            <button type="button" className={prodCss.primary} disabled={Boolean(busy) || !variantName.trim()} onClick={() => void generateSpoilerFreeVariant()}>
              {busy === "variant" ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Generate Varian Anti-Spoiler (1-Pass)" : "Generate Spoiler-Free Variant (1-Pass)")}
            </button>
          </div>
        </div>
      )}

      {openTool === "casting" && (
        <div className={css.directorBody}>
          <small className={css.directorHint}>
            {isId
              ? "Hasilkan 4 variasi wajah pada latar abu-abu #808080 (4 kredit) — otomatis dipotong menjadi 4 kandidat di Media Library (0 kredit)."
              : "Generate 4 distinct face candidates on neutral #808080 gray (4 credits) — auto-sliced into 4 portraits in Media Library (0 credits)."}
          </small>
          <label className="studioField">
            <FieldCaption required>{isId ? "Arketipe wajah" : "Face archetype"}</FieldCaption>
            <input required
              value={archetypeNotes}
              onChange={(e) => setArchetypeNotes(e.target.value)}
              placeholder={isId ? "Deskripsi arketipe wajah (usia, rahang, rambut, ciri khas)..." : "Face archetype notes (age, jawline, hair, distinct flaws)..."}
            />
          </label>
          <label className="studioField">
            <FieldCaption>{isId ? "Petunjuk kostum" : "Wardrobe cue"}</FieldCaption>
            <input
              value={wardrobeHint}
              onChange={(e) => setWardrobeHint(e.target.value)}
              placeholder={isId ? "mis. Kerah mantel kulit..." : "e.g. Leather coat collar..."}
            />
          </label>
          <div>
            <button type="button" className={prodCss.primary} disabled={Boolean(busy) || !archetypeNotes.trim()} onClick={() => void runCastingFunnel()}>
              {busy === "casting" ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Generate 4-Face Grid (4 cr)" : "Generate 4-Face Grid (4 cr)")}
            </button>
          </div>
        </div>
      )}

      {openTool === "lineup" && (
        <div className={css.directorBody}>
          <label className="studioField">
            <FieldCaption required>{isId ? "Nama grup" : "Group name"}</FieldCaption>
            <input required
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder={isId ? "Nama grup/faksi (mis. Penjaga Gerbang Utara)" : "Group/faction name (e.g. North Gate Guards)"}
            />
          </label>
          <label className="studioField">
            <FieldCaption required>{isId ? "Anggota grup" : "Group members"}</FieldCaption>
            <textarea required
              rows={3}
              value={membersText}
              onChange={(e) => setMembersText(e.target.value)}
              placeholder={isId ? "1 karakter per baris, format Nama: Peran (min 2)" : "1 character per line, format Name: Role (min 2)"}
            />
          </label>
          <div>
            <button type="button" className={prodCss.primary} disabled={Boolean(busy) || !groupName.trim()} onClick={() => void runSupportingLineup()}>
              {busy === "lineup" ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Generate Lineup 1 Gambar (7 cr)" : "Generate 1-Image Lineup (7 cr)")}
            </button>
          </div>
        </div>
      )}

      {openTool === "voice" && (
        <div className={css.directorBody}>
          <small className={css.directorHint}>
            {isId
              ? "Rancang suara dari kepribadian & vibe karakter (tanpa slider kaku) lalu kunci ke profil suara."
              : "Design voice from character personality & vibe (instead of robotic pitch sliders) and bind directly."}
          </small>
          <label className="studioField">
            <FieldCaption>{isId ? "Nuansa suara" : "Voice character"}</FieldCaption>
            <textarea
              rows={2}
              value={vibePrompt}
              onChange={(e) => setVibePrompt(e.target.value)}
              placeholder={isId ? "Tambahkan nuansa (mis. tenang, sinis, serak berpengalaman)..." : "Vibe override (e.g. calm, cynical, weathered baritone)..."}
            />
          </label>
          <div>
            <button type="button" className={prodCss.primary} disabled={Boolean(busy)} onClick={() => void designPersonaVoice()}>
              {busy === "voice" ? (isId ? "Merancang Suara..." : "Designing Voice...") : (isId ? "Generate Pratinjau Suara Persona" : "Generate Persona Voice Preview")}
            </button>
          </div>
          {designedJobSummary && <small className={css.directorNote}>{designedJobSummary}</small>}
          {designedJobId && (
            <div className={css.directorNote}>
              <small>
                {isId ? "Status Pratinjau" : "Preview Status"}: <strong>{designedJobStatus || "QUEUED"}</strong>
              </small>
              {designedAssetId && designedJobStatus === "COMPLETED" && (
                <audio controls preload="none" src={`/api/v1/assets/${designedAssetId}/content`} />
              )}
              {designedVoiceId && designedJobStatus === "COMPLETED" && (
                <div className={css.directorBindRow}>
                  <code>{designedVoiceId}</code>
                  <button
                    type="button"
                    className={prodCss.primary}
                    disabled={Boolean(busy)}
                    onClick={() => void bindVoice(designedVoiceId, designedAssetId)}
                  >
                    {isId ? "Kunci Suara Ini (1-Klik)" : "Bind This Voice (1-Click)"}
                  </button>
                </div>
              )}
            </div>
          )}

        </div>
      )}

      {openTool === "videoId" && (
        <div className={css.directorBody}>
          <small className={css.directorHint}>
            {isId
              ? "Buat klip referensi 2-panel (kiri: close-up berbicara, kanan: full-body turnaround) untuk mengunci wajah, gestur & suara pada video referensi HappyWan."
              : "Generate a 2-panel Video ID clip (left: speaking close-up, right: full-body turnaround) to lock identity & gestures for HappyWan multi-reference video."}
          </small>
          {videoIdAssetId && (
            <div className={css.directorNote}>
              <small>{isId ? "Video ID Aktif Terpasang" : "Active Bound Video ID"}</small>
              <video
                controls
                playsInline
                preload="metadata"
                src={`/api/v1/assets/${videoIdAssetId}/content`}
                style={{ width: "100%", maxWidth: 360, borderRadius: 8 }}
              />
            </div>
          )}
          <div>
            <button type="button" className={prodCss.primary} disabled={Boolean(busy)} onClick={() => void generateVideoId()}>
              {busy === "videoId" ? (isId ? "Mengantrekan..." : "Queueing...") : (isId ? "Generate Character Video ID (5d)" : "Generate Character Video ID (5s)")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
