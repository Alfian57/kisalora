"use client";

import { FieldCaption } from "@/app/form-fields";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  onboardingCreatorRoles,
  onboardingDiscoverySources,
  onboardingExperienceLevels,
  onboardingPrimaryFormats,
  onboardingTeamSizes,
  type OnboardingCreatorRole,
  type OnboardingDiscoverySource,
  type OnboardingExperienceLevel,
  type OnboardingGoal,
  type OnboardingPrimaryFormat,
  type OnboardingTeamSize,
} from "@/db/schema";
import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";

type OnboardingCopy = typeof messages.onboardingPage;

export function OnboardingWizard({
  copy,
  initialLocale,
  initialGoal,
}: {
  copy: OnboardingCopy;
  initialLocale: "en" | "id";
  initialGoal: OnboardingGoal | null;
}) {
  const router = useRouter();
  const [goal, setGoal] = useState<OnboardingGoal>(initialGoal ?? "story");
  const [discoverySource, setDiscoverySource] = useState<OnboardingDiscoverySource>("youtube");
  const [discoverySourceDetail, setDiscoverySourceDetail] = useState("");
  const [creatorRole, setCreatorRole] = useState<OnboardingCreatorRole>("solo_creator");
  const [experienceLevel, setExperienceLevel] = useState<OnboardingExperienceLevel>("beginner");
  const [primaryFormat, setPrimaryFormat] = useState<OnboardingPrimaryFormat>("vertical_shorts");
  const [teamSize, setTeamSize] = useState<OnboardingTeamSize>("solo");
  const [locale, setLocale] = useState<"en" | "id">(initialLocale);
  const [storyLanguage, setStoryLanguage] = useState<"en" | "id" | null>(null);
  const [starterAction, setStarterAction] = useState<"sample" | "blank" | "skip">("sample");
  const [projectName, setProjectName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cards: Array<{ id: OnboardingGoal; image: string; title: string; desc: string }> = [
    { id: "story", image: "/marketing/onboarding/story.webp", title: copy.goalStoryTitle, desc: copy.goalStoryDesc },
    { id: "short_video", image: "/marketing/onboarding/video.webp", title: copy.goalVideoTitle, desc: copy.goalVideoDesc },
    { id: "characters", image: "/marketing/onboarding/characters.webp", title: copy.goalCharactersTitle, desc: copy.goalCharactersDesc },
  ];

  async function finish(action: typeof starterAction) {
    if (busy) return;
    if (action === "blank" && projectName.trim().length > 120) {
      setError(copy.projectNameTooLong);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/me/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          goal,
          discoverySource,
          discoverySourceDetail: discoverySourceDetail.trim(),
          creatorRole,
          experienceLevel,
          primaryFormat,
          teamSize,
          locale,
          starterAction: action,
          ...(action === "blank" && projectName.trim() ? { projectName: projectName.trim() } : {}),
          projectLanguage: storyLanguage ?? locale,
        }),
      });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      const body = (await response.json()) as { data?: { createdUniverseId?: string | null } };
      const createdUniverseId = body.data?.createdUniverseId;
      if (createdUniverseId) {
        router.push(`/${locale}/studio/universes/${createdUniverseId}`);
      } else {
        router.push(`/${locale}/studio`);
      }
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => { event.preventDefault(); void finish(starterAction); }}
      style={{ display: "grid", gap: "1.5rem", maxWidth: "64rem", margin: "0 auto" }}
    >
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 className={styles.title}>{copy.title}</h1>
          <p className={styles.intro}>{copy.subtitle}</p>
        </div>
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => void finish("skip")}>
          {copy.skipLink}
        </button>
      </header>

      <section className={styles.panel} aria-labelledby="onboarding-discovery-heading" style={{ display: "grid", gap: "1rem" }}>
        <h2 id="onboarding-discovery-heading" style={{ margin: 0, fontSize: "1.05rem" }}>{copy.discoveryHeading}</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          {onboardingDiscoverySources.map((src) => {
            const active = discoverySource === src;
            return (
              <button
                key={src}
                type="button"
                aria-pressed={active}
                onClick={() => setDiscoverySource(src)}
                style={{
                  padding: "0.5rem 0.9rem",
                  borderRadius: "999px",
                  border: active ? "2px solid #DFBE78" : "1px solid rgba(223,190,120,0.24)",
                  background: active ? "rgba(223,190,120,0.14)" : "transparent",
                  color: "inherit",
                  cursor: "pointer",
                  fontSize: "0.88rem",
                  fontWeight: active ? 700 : 500,
                }}
              >
                {copy.discoveryOptions[src]}
              </button>
            );
          })}
        </div>
        <input
          type="text"
          className={styles.input}
          maxLength={240}
          value={discoverySourceDetail}
          onChange={(e) => setDiscoverySourceDetail(e.target.value)}
          placeholder={copy.discoveryDetailPlaceholder}
          aria-label={copy.discoveryDetailPlaceholder}
        />

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))", gap: "0.85rem" }}>
          <label style={{ display: "grid", gap: "0.35rem" }}>
            <FieldCaption>{copy.roleLabel}</FieldCaption>
            <select className={styles.input} value={creatorRole} onChange={(e) => setCreatorRole(e.target.value as OnboardingCreatorRole)}>
              {onboardingCreatorRoles.map((r) => <option key={r} value={r}>{copy.roleOptions[r]}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: "0.35rem" }}>
            <FieldCaption>{copy.experienceLabel}</FieldCaption>
            <select className={styles.input} value={experienceLevel} onChange={(e) => setExperienceLevel(e.target.value as OnboardingExperienceLevel)}>
              {onboardingExperienceLevels.map((lvl) => <option key={lvl} value={lvl}>{copy.experienceOptions[lvl]}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: "0.35rem" }}>
            <FieldCaption>{copy.formatLabel}</FieldCaption>
            <select className={styles.input} value={primaryFormat} onChange={(e) => setPrimaryFormat(e.target.value as OnboardingPrimaryFormat)}>
              {onboardingPrimaryFormats.map((fmt) => <option key={fmt} value={fmt}>{copy.formatOptions[fmt]}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: "0.35rem" }}>
            <FieldCaption>{copy.teamSizeLabel}</FieldCaption>
            <select className={styles.input} value={teamSize} onChange={(e) => setTeamSize(e.target.value as OnboardingTeamSize)}>
              {onboardingTeamSizes.map((sz) => <option key={sz} value={sz}>{copy.teamSizeOptions[sz]}</option>)}
            </select>
          </label>
        </div>
      </section>

      <section className={styles.panel} aria-labelledby="onboarding-goal-heading">
        <h2 id="onboarding-goal-heading" style={{ marginTop: 0, fontSize: "1.05rem" }}>{copy.goalHeading}</h2>
        <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fit, minmax(16rem, 1fr))" }}>
          {cards.map((card) => {
            const active = goal === card.id;
            return (
              <button
                key={card.id}
                type="button"
                aria-pressed={active}
                onClick={() => setGoal(card.id)}
                style={{
                  textAlign: "left",
                  padding: "0.85rem",
                  borderRadius: "0.75rem",
                  border: active ? "2px solid #DFBE78" : "1px solid rgba(223,190,120,0.25)",
                  background: active ? "rgba(223,190,120,0.09)" : "transparent",
                  color: "inherit",
                  cursor: "pointer",
                  display: "grid",
                  gap: "0.65rem",
                }}
              >
                <Image src={card.image} alt={card.title} width={640} height={360} style={{ width: "100%", height: "auto", borderRadius: "0.5rem" }} />
                <strong style={{ fontSize: "1rem" }}>{card.title}</strong>
                <span style={{ fontSize: "0.86rem", opacity: 0.85 }}>{card.desc}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className={styles.panel} style={{ display: "grid", gap: "1rem" }}>
        <label style={{ display: "grid", gap: "0.4rem", maxWidth: "18rem" }}>
          <FieldCaption>{copy.languageLabel}</FieldCaption>
          <select className={styles.input} value={locale} onChange={(event) => setLocale(event.target.value === "id" ? "id" : "en")}>
            <option value="en">{copy.langEn}</option>
            <option value="id">{copy.langId}</option>
          </select>
        </label>

        <fieldset style={{ border: "none", padding: 0, margin: 0, display: "grid", gap: "0.5rem" }}>
          <legend style={{ fontWeight: 600, marginBottom: "0.4rem" }}>{copy.starterHeading}</legend>
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input type="radio" name="starterAction" value="sample" checked={starterAction === "sample"} onChange={() => setStarterAction("sample")} />
            <span>{copy.starterSample}</span>
          </label>
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input type="radio" name="starterAction" value="blank" checked={starterAction === "blank"} onChange={() => setStarterAction("blank")} />
            <span>{copy.starterBlank}</span>
          </label>
          {starterAction === "blank" && (
            <>
              <label className="studioField" style={{ maxWidth: "24rem", marginLeft: "1.5rem" }}>
                <FieldCaption>{copy.projectNameLabel}</FieldCaption>
                <input
                type="text"
                className={styles.input}
                maxLength={120}
                value={projectName}
                onChange={(event) => setProjectName(event.target.value)}
                placeholder={copy.projectNamePlaceholder}
                aria-label={copy.projectNameLabel}
              />
              </label>
              <label>
                <FieldCaption>{copy.storyLanguageLabel}</FieldCaption>
                <select className={styles.input} value={storyLanguage ?? locale} onChange={(event) => setStoryLanguage(event.target.value === "id" ? "id" : "en")}>
                  <option value="en">{copy.langEn}</option>
                  <option value="id">{copy.langId}</option>
                </select>
              </label>
            </>
          )}
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input type="radio" name="starterAction" value="skip" checked={starterAction === "skip"} onChange={() => setStarterAction("skip")} />
            <span>{copy.starterSkip}</span>
          </label>
        </fieldset>
      </section>

      {error ? <p role="alert" style={{ color: "#FF9486", margin: 0 }}>{error}</p> : null}

      <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
        <button type="submit" className={styles.primary} disabled={busy}>
          {busy ? copy.saving : copy.continueButton}
        </button>
      </div>
    </form>
  );
}
