import Image from "next/image";
import { Icon } from "@/app/studio-icon";
import type { Locale, homePath } from "@/i18n/routing";
import { JsonLd, SEO_COPY, getSiteOrigin } from "@/lib/seo";
import type messages from "@/messages/en.json";
import editTable from "@/public/marketing/landing/archive-edit.webp";
import landing from "./landing.module.css";
import type { InformationPage } from "./site-information";
import styles from "./site-information.module.css";

type PublicCopy = typeof messages.publicInfo;
type Home = ReturnType<typeof homePath>;

export function InformationStructuredData({
  page,
  locale,
  copy,
}: {
  page: InformationPage;
  locale: Locale;
  copy: PublicCopy;
}) {
  const origin = getSiteOrigin();
  const homeUrl = `${origin}/${locale}`;
  const pageUrl = `${homeUrl}/${page}`;
  const pageCopy = copy.pages[page];
  const inLanguage = locale === "id" ? "id-ID" : "en-US";
  const graph: Array<Record<string, unknown>> = [
    {
      "@type": "BreadcrumbList",
      "@id": `${pageUrl}#breadcrumb`,
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: SEO_COPY[locale].breadcrumbHome,
          item: homeUrl,
        },
        {
          "@type": "ListItem",
          position: 2,
          name: pageCopy.title,
          item: pageUrl,
        },
      ],
    },
    {
      "@type": page === "about" ? "AboutPage" : page === "support" ? "ContactPage" : "WebPage",
      "@id": `${pageUrl}#webpage`,
      url: pageUrl,
      name: pageCopy.title,
      description: pageCopy.introduction,
      inLanguage,
      isPartOf: { "@id": `${origin}/#website` },
      breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
    },
  ];

  if (page === "support") {
    graph.push({
      "@type": "FAQPage",
      "@id": `${pageUrl}#faq`,
      url: `${pageUrl}#support-questions`,
      inLanguage,
      mainEntity: copy.pages.support.questions.map(({ question, answer }) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: {
          "@type": "Answer",
          text: answer,
        },
      })),
    });
  }

  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@graph": graph,
      }}
    />
  );
}

const aboutStepIcons = ["compass", "film", "check"] as const;

const supportTopics = [
  { id: "account", path: "/forgot-password", icon: "lock" as const },
  { id: "projects", path: "/studio", icon: "folder" as const },
  { id: "billing", path: "/studio/billing", icon: "wallet" as const },
] as const;

const policyPages = ["privacy", "terms", "refund-policy", "acceptable-use"] as const;
type PolicyPage = (typeof policyPages)[number];

const policyPaths: Record<PolicyPage, string> = {
  privacy: "/studio/settings",
  terms: "#pricing",
  "refund-policy": "/support#contact-support",
  "acceptable-use": "/support#report-content",
};

const policyIcons: Record<PolicyPage, "lock" | "script" | "wallet" | "warning"> = {
  privacy: "lock",
  terms: "script",
  "refund-policy": "wallet",
  "acceptable-use": "warning",
};

function formatIndex(index: number): string {
  return String(index + 1).padStart(2, "0");
}

export function AboutContent({ copy, home }: { copy: PublicCopy["pages"]["about"]; home: Home }) {
  return (
    <>
      <section className={styles.heroBand}>
        <header className={`${styles.container} ${styles.hero} ${styles.aboutHero}`}>
          <div className={styles.heroText}>
            <p className={styles.eyebrow}>
              <Icon name="sparkles" size={15} />
              <span>{copy.title}</span>
            </p>
            <h1 className={styles.title}>{copy.heading}</h1>
            <p className={styles.introduction}>{copy.introduction}</p>
            <div className={styles.actions}>
              <a className={landing.heroAction} href={`${home}/sign-up`}>
                {copy.start} <span aria-hidden="true">→</span>
              </a>
              <a className={styles.secondaryAction} href={`${home}#example`}>
                {copy.example} <span aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
          <figure className={styles.featureImage}>
            <div className={styles.featureFrame}>
              <Image
                alt={copy.imageAlt}
                fetchPriority="high"
                loading="eager"
                priority
                sizes="(max-width: 48rem) 94vw, (max-width: 88rem) 48vw, 640px"
                src={editTable}
              />
            </div>
            <figcaption>{copy.imageCaption}</figcaption>
          </figure>
        </header>
      </section>

      <section aria-labelledby="about-workflow" className={styles.contentSurface}>
        <div className={styles.container}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle} id="about-workflow">{copy.workflowTitle}</h2>
          </div>
          <ol className={styles.cardGrid} role="list">
            {copy.steps.map(({ heading, body }, index) => (
              <li className={styles.featureCard} key={heading}>
                <div className={styles.cardHeader}>
                  <div className={styles.cardTitleGroup}>
                    <span className={styles.cardIcon} aria-hidden="true">
                      <Icon name={aboutStepIcons[index] ?? "sparkles"} size={20} />
                    </span>
                    <h3>{heading}</h3>
                  </div>
                  <span className={styles.cardNumber} aria-hidden="true">{formatIndex(index)}</span>
                </div>
                <p>{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}

export function SupportContent({ copy, home }: { copy: PublicCopy["pages"]["support"]; home: Home }) {
  return (
    <>
      <section className={styles.heroBand}>
        <header className={`${styles.container} ${styles.hero}`}>
          <div className={styles.heroText}>
            <p className={styles.eyebrow}>
              <Icon name="chat" size={15} />
              <span>{copy.title}</span>
            </p>
            <h1 className={styles.title}>{copy.heading}</h1>
            <p className={styles.introduction}>{copy.introduction}</p>
            <div className={styles.actions}>
              <a className={landing.heroAction} href={`mailto:${copy.contactEmail}`}>
                <span className={styles.inlineLabel}>
                  <Icon name="mail" size={16} />
                  <span>{copy.contactEmail}</span>
                </span>
                <span aria-hidden="true">→</span>
              </a>
              <a className={styles.secondaryAction} href={`${home}/refund-policy`}>
                {copy.refundAction} <span aria-hidden="true">→</span>
              </a>
            </div>
          </div>
        </header>
      </section>

      <section className={styles.contentSurface}>
        <div className={styles.container}>
          <ul className={styles.cardGrid} role="list">
            {supportTopics.map(({ id, path, icon }, index) => {
              const { heading, body, action } = copy.topics[id];
              return (
                <li className={styles.featureCard} key={id}>
                  <div className={styles.cardHeader}>
                    <div className={styles.cardTitleGroup}>
                      <span className={styles.cardIcon} aria-hidden="true">
                        <Icon name={icon} size={20} />
                      </span>
                      <h2>{heading}</h2>
                    </div>
                    <span className={styles.cardNumber} aria-hidden="true">{formatIndex(index)}</span>
                  </div>
                  <p>{body}</p>
                  <a className={styles.textLink} href={`${home}${path}`}>
                    {action} <span aria-hidden="true">→</span>
                  </a>
                </li>
              );
            })}
          </ul>

          <div className={styles.supportDetails}>
            <section aria-labelledby="support-questions" className={styles.faqPanel}>
              <h2 className={styles.sectionTitle} id="support-questions">{copy.questionsTitle}</h2>
              <div className={styles.questions}>
                {copy.questions.map(({ question, answer }) => (
                  <details key={question} suppressHydrationWarning>
                    <summary>{question}</summary>
                    <div className={styles.answer}><p>{answer}</p></div>
                  </details>
                ))}
              </div>
            </section>

            <div className={styles.supportAside}>
              <section aria-labelledby="contact-support-title" className={`${styles.asideCard} ${styles.asideHighlight}`} id="contact-support">
                <div className={styles.cardTitleGroup}>
                  <span className={styles.cardIcon} aria-hidden="true">
                    <Icon name="mail" size={20} />
                  </span>
                  <h2 id="contact-support-title">{copy.contactTitle}</h2>
                </div>
                <p>{copy.contactBody}</p>
                <a className={styles.textLink} href={`mailto:${copy.contactEmail}`}>
                  {copy.contactEmail} <span aria-hidden="true">→</span>
                </a>
              </section>

              <section aria-labelledby="report-content-title" className={styles.asideCard} id="report-content">
                <div className={styles.cardTitleGroup}>
                  <span className={styles.cardIcon} aria-hidden="true">
                    <Icon name="warning" size={20} />
                  </span>
                  <h2 id="report-content-title">{copy.reportTitle}</h2>
                </div>
                <p>{copy.reportBody}</p>
                <a className={styles.textLink} href={`${home}/acceptable-use`}>
                  {copy.reportPolicy} <span aria-hidden="true">→</span>
                </a>
              </section>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

export function PolicyContent({
  page, copy, home,
}: { page: PolicyPage; copy: PublicCopy; home: Home }) {
  const policy = copy.pages[page];
  const sections = Object.entries(policy.sections);
  const supportEmail = copy.pages.support.contactEmail;

  return (
    <>
      <section className={styles.heroBand}>
        <header className={`${styles.container} ${styles.hero}`}>
          <div className={styles.heroText}>
            <p className={styles.eyebrow}>
              <Icon name={policyIcons[page]} size={15} />
              <span>{copy.draft}</span>
            </p>
            <h1 className={styles.title}>{policy.heading}</h1>
            <p className={styles.introduction}>{policy.introduction}</p>
            <div className={styles.metaRow}>
              <span className={styles.metaItem}>
                <Icon name="check" size={15} />
                <span>{copy.merchantNote}</span>
              </span>
              <span className={styles.metaItem}>
                <Icon name="globe" size={15} />
                <span>{copy.operatorNote}</span>
              </span>
              <span className={styles.metaItem}>
                <span>{copy.effectiveDate}</span>
              </span>
              <a className={styles.metaLink} href={`mailto:${supportEmail}`}>
                <Icon name="mail" size={15} />
                <span>{supportEmail}</span>
              </a>
            </div>
          </div>
        </header>
      </section>

      <div className={styles.contentSurface}>
        <div className={`${styles.container} ${styles.policyLayout}`}>
          <aside className={styles.policySidebar}>
            <nav aria-labelledby="policy-index-title" className={styles.policyIndex}>
              <p className={styles.sidebarLabel} id="policy-index-title">{copy.onThisPage}</p>
              <ol className={styles.tocList} role="list">
                {sections.map(([id, { heading }], index) => (
                  <li key={id}>
                    <a href={`#${id}`}>
                      <span className={styles.tocNumber} aria-hidden="true">{formatIndex(index)}</span>
                      <span>{heading}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </nav>

            <nav aria-labelledby="related-policies-title" className={styles.policySwitcher}>
              <p className={styles.sidebarLabel} id="related-policies-title">{copy.relatedPolicies}</p>
              <ul className={styles.switcherList} role="list">
                {policyPages.map((item) => (
                  <li key={item}>
                    <a
                      aria-current={item === page ? "page" : undefined}
                      href={`${home}/${item}`}
                    >
                      <Icon name={policyIcons[item]} size={15} />
                      <span>{copy.pages[item].title}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>

          <div className={styles.policyArticle}>
            {sections.map(([id, { heading, body }], index) => (
              <section
                aria-labelledby={`${id}-heading`}
                className={styles.policyCard}
                id={id}
                key={id}
                tabIndex={-1}
              >
                <div className={styles.policyCardHeader}>
                  <span className={styles.cardNumber} aria-hidden="true">{formatIndex(index)}</span>
                  <h2 id={`${id}-heading`}>{heading}</h2>
                </div>
                <p>{body}</p>
              </section>
            ))}

            <div className={styles.policyFooterBar}>
              <a className={landing.heroAction} href={`${home}${policyPaths[page]}`}>
                {policy.action} <span aria-hidden="true">→</span>
              </a>
              <a className={styles.secondaryAction} href={`mailto:${supportEmail}`}>
                <Icon name="mail" size={15} />
                <span>{supportEmail}</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
