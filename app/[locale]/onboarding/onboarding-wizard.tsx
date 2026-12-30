"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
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
import { homePath, routing } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import emblem from "@/public/brand/kisalora-emblem-transparent.png";
import { DiscoveryBrandIcon } from "./discovery-icons";
import css from "./onboarding.module.css";

type OnboardingCopy = typeof messages.onboardingPage;

const languageNames = { en: "English", id: "Bahasa Indonesia" } as const;

export function OnboardingWizard({
  copy,
  languageNavLabel,
  initialLocale,
  initialGoal,
}: {
  copy: OnboardingCopy;
  languageNavLabel: string;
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cards: Array<{ id: OnboardingGoal; image: string; title: string; desc: string }> = [
    { id: "story", image: "/marketing/onboarding/story.webp", title: copy.goalStoryTitle, desc: copy.goalStoryDesc },
    { id: "short_video", image: "/marketing/onboarding/video.webp", title: copy.goalVideoTitle, desc: copy.goalVideoDesc },
    { id: "characters", image: "/marketing/onboarding/characters.webp", title: copy.goalCharactersTitle, desc: copy.goalCharactersDesc },
  ];

  async function finish(action: "sample" | "skip") {
    if (busy) return;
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
          locale: initialLocale,
          starterAction: action,
        }),
      });
      if (!response.ok) {
        setError(copy.errorGeneric);
        return;
      }
      router.push(`/${initialLocale}/studio`);
      router.refresh();
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css.canvas}>
      <form
        className={css.shell}
        onSubmit={(event) => { event.preventDefault(); void finish("sample"); }}
      >
        <div className={css.topBar}>
          <div className={css.brandMark}>
            <span className={css.brandEmblemBox} aria-hidden="true">
              <Image src={emblem} alt="" width={24} height={24} sizes="24px" priority />
            </span>
            <span className={css.brandWordmark}>Kisalora</span>
          </div>

          <nav aria-label={languageNavLabel} className={css.localeNav}>
            <Icon name="globe" size={15} />
            {routing.locales.map((language) =>
              language === initialLocale ? (
                <span
                  key={language}
                  aria-current="page"
                  className={css.localeItem}
                  lang={language}
                >
                  <span aria-hidden="true">{language.toUpperCase()}</span>
                  <span className="sr-only">{languageNames[language]}</span>
                </span>
              ) : (
                <Link
                  key={language}
                  className={css.localeItem}
                  aria-label={`${language.toUpperCase()} — ${languageNames[language]}`}
                  href={`${homePath(language)}/onboarding`}
                  hrefLang={language}
                  lang={language}
                >
                  {language.toUpperCase()}
                </Link>
              ),
            )}
          </nav>
        </div>

        <header className={css.hero}>
          <h1 className={css.title}>{copy.title}</h1>
          <p className={css.subtitle}>{copy.subtitle}</p>
        </header>

        <section className={css.sectionCard} aria-labelledby="onboarding-goal-heading">
          <div className={css.sectionHead}>
            <span className={css.sectionIcon} aria-hidden="true">
              <Icon name="sparkles" size={18} />
            </span>
            <h2 id="onboarding-goal-heading" className={css.sectionTitle}>{copy.goalHeading}</h2>
          </div>

          <div className={css.goalGrid}>
            {cards.map((card) => {
              const active = goal === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  aria-pressed={active}
                  className={css.goalCard}
                  onClick={() => setGoal(card.id)}
                >
                  <span className={css.goalMedia}>
                    <Image src={card.image} alt={card.title} width={640} height={360} sizes="(max-width: 900px) 100vw, 310px" />
                    <span className={css.goalCheck} aria-hidden="true">
                      <Icon name="check" size={14} />
                    </span>
                  </span>
                  <span className={css.goalBody}>
                    <strong className={css.goalTitle}>{card.title}</strong>
                    <span className={css.goalDesc}>{card.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className={css.sectionCard} aria-labelledby="onboarding-discovery-heading">
          <div className={css.sectionHead}>
            <span className={css.sectionIcon} aria-hidden="true">
              <Icon name="users" size={18} />
            </span>
            <h2 id="onboarding-discovery-heading" className={css.sectionTitle}>{copy.discoveryHeading}</h2>
          </div>

          <div className={css.discoveryGrid}>
            {onboardingDiscoverySources.map((src) => {
              const active = discoverySource === src;
              return (
                <button
                  key={src}
                  type="button"
                  aria-pressed={active}
                  className={css.discoveryChip}
                  onClick={() => setDiscoverySource(src)}
                >
                  <span className={css.discoveryIconBadge} aria-hidden="true">
                    <DiscoveryBrandIcon source={src} className={css.discoveryIcon} />
                  </span>
                  <span>{copy.discoveryOptions[src]}</span>
                </button>
              );
            })}
          </div>

          <input
            type="text"
            className={css.control}
            maxLength={240}
            value={discoverySourceDetail}
            onChange={(e) => setDiscoverySourceDetail(e.target.value)}
            placeholder={copy.discoveryDetailPlaceholder}
            aria-label={copy.discoveryDetailPlaceholder}
          />

          <hr className={css.divider} />

          <div className={css.profileGrid}>
            <label className={css.field}>
              <span className={css.fieldLabel}><FieldCaption>{copy.roleLabel}</FieldCaption></span>
              <select className={css.control} value={creatorRole} onChange={(e) => setCreatorRole(e.target.value as OnboardingCreatorRole)}>
                {onboardingCreatorRoles.map((r) => <option key={r} value={r}>{copy.roleOptions[r]}</option>)}
              </select>
            </label>
            <label className={css.field}>
              <span className={css.fieldLabel}><FieldCaption>{copy.experienceLabel}</FieldCaption></span>
              <select className={css.control} value={experienceLevel} onChange={(e) => setExperienceLevel(e.target.value as OnboardingExperienceLevel)}>
                {onboardingExperienceLevels.map((lvl) => <option key={lvl} value={lvl}>{copy.experienceOptions[lvl]}</option>)}
              </select>
            </label>
            <label className={css.field}>
              <span className={css.fieldLabel}><FieldCaption>{copy.formatLabel}</FieldCaption></span>
              <select className={css.control} value={primaryFormat} onChange={(e) => setPrimaryFormat(e.target.value as OnboardingPrimaryFormat)}>
                {onboardingPrimaryFormats.map((fmt) => <option key={fmt} value={fmt}>{copy.formatOptions[fmt]}</option>)}
              </select>
            </label>
            <label className={css.field}>
              <span className={css.fieldLabel}><FieldCaption>{copy.teamSizeLabel}</FieldCaption></span>
              <select className={css.control} value={teamSize} onChange={(e) => setTeamSize(e.target.value as OnboardingTeamSize)}>
                {onboardingTeamSizes.map((sz) => <option key={sz} value={sz}>{copy.teamSizeOptions[sz]}</option>)}
              </select>
            </label>
          </div>
        </section>

        {error ? <p className={css.errorBanner} role="alert">{error}</p> : null}

        <div className={css.footerActions}>
          <button
            type="button"
            className={css.skipBtn}
            disabled={busy}
            onClick={() => void finish("skip")}
          >
            {copy.skipLink}
          </button>
          <button type="submit" className={css.continueBtn} disabled={busy}>
            <span>{busy ? copy.saving : copy.continueButton}</span>
            <Icon name="chevronRight" size={16} />
          </button>
        </div>
      </form>
    </div>
  );
}
