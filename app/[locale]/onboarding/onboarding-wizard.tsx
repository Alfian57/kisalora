"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { OnboardingGoal } from "@/db/schema";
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
  const [locale, setLocale] = useState<"en" | "id">(initialLocale);
  const [storyLanguage, setStoryLanguage] = useState<"en" | "id" | null>(null);
  const [starterAction, setStarterAction] = useState<"sample" | "blank" | "skip">("sample");
  const [projectName, setProjectName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cards: Array<{
    id: OnboardingGoal;
    image: string;
    title: string;
    desc: string;
  }> = [
    {
      id: "story",
      image: "/marketing/onboarding/story.webp",
      title: copy.goalStoryTitle,
      desc: copy.goalStoryDesc,
    },
    {
      id: "short_video",
      image: "/marketing/onboarding/video.webp",
      title: copy.goalVideoTitle,
      desc: copy.goalVideoDesc,
    },
    {
      id: "characters",
      image: "/marketing/onboarding/characters.webp",
      title: copy.goalCharactersTitle,
      desc: copy.goalCharactersDesc,
    },
  ];

  async function finish(action: typeof starterAction) {
    if (busy) return;
    if (action === "blank" && projectName.trim().length > 120) { setError(copy.projectNameTooLong); return; }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/me/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          goal,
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
    <form onSubmit={(event) => { event.preventDefault(); void finish(starterAction); }} style={{ display: "grid", gap: "1.5rem", maxWidth: "64rem", margin: "0 auto" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 className={styles.title}>{copy.title}</h1>
          <p className={styles.intro}>{copy.subtitle}</p>
        </div>
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => void finish("skip")}>
          {copy.skipLink}
        </button>
      </header>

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
                  border: active ? "2px solid var(--gold, #c9a24b)" : "1px solid var(--line, rgba(201,162,75,0.25))",
                  background: active ? "rgba(201,162,75,0.09)" : "transparent",
                  color: "inherit",
                  cursor: "pointer",
                  display: "grid",
                  gap: "0.65rem",
                }}
              >
                <Image
                  src={card.image}
                  alt={card.title}
                  width={640}
                  height={360}
                  style={{ width: "100%", height: "auto", borderRadius: "0.5rem" }}
                />
                <strong style={{ fontSize: "1rem" }}>{card.title}</strong>
                <span style={{ fontSize: "0.86rem", opacity: 0.85 }}>{card.desc}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className={styles.panel} style={{ display: "grid", gap: "1rem" }}>
        <label style={{ display: "grid", gap: "0.4rem", maxWidth: "18rem" }}>
          <span>{copy.languageLabel}</span>
          <select
            className={styles.input}
            value={locale}
            onChange={(event) => setLocale(event.target.value === "id" ? "id" : "en")}
          >
            <option value="en">{copy.langEn}</option>
            <option value="id">{copy.langId}</option>
          </select>
        </label>

        <fieldset style={{ border: "none", padding: 0, margin: 0, display: "grid", gap: "0.5rem" }}>
          <legend style={{ fontWeight: 600, marginBottom: "0.4rem" }}>{copy.starterHeading}</legend>
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input
              type="radio"
              name="starterAction"
              value="sample"
              checked={starterAction === "sample"}
              onChange={() => setStarterAction("sample")}
            />
            <span>{copy.starterSample}</span>
          </label>
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input
              type="radio"
              name="starterAction"
              value="blank"
              checked={starterAction === "blank"}
              onChange={() => setStarterAction("blank")}
            />
            <span>{copy.starterBlank}</span>
          </label>
          {starterAction === "blank" && (
            <>
            <input
              type="text"
              className={styles.input}
              style={{ maxWidth: "24rem", marginLeft: "1.5rem" }}
              maxLength={120}
              value={projectName}
              onChange={(event) => setProjectName(event.target.value)}
              placeholder={copy.projectNamePlaceholder}
              aria-label={copy.projectNamePlaceholder}
            />
            <label>{copy.storyLanguageLabel}
              <select className={styles.input} value={storyLanguage ?? locale} onChange={(event) => setStoryLanguage(event.target.value === "id" ? "id" : "en")}>
                <option value="en">{copy.langEn}</option><option value="id">{copy.langId}</option>
              </select>
            </label>
            </>
          )}
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input
              type="radio"
              name="starterAction"
              value="skip"
              checked={starterAction === "skip"}
              onChange={() => setStarterAction("skip")}
            />
            <span>{copy.starterSkip}</span>
          </label>
        </fieldset>
      </section>

      {error ? <p role="alert" style={{ color: "var(--danger, #e06c75)", margin: 0 }}>{error}</p> : null}

      <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
        <button type="submit" className={styles.primary} disabled={busy}>
          {busy ? copy.saving : copy.continueButton}
        </button>
      </div>
    </form>
  );
}
