import Image from "next/image";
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

const supportTopics = [
  { id: "account", path: "/forgot-password" },
  { id: "projects", path: "/studio" },
  { id: "billing", path: "/studio/billing" },
] as const;

const policyPaths = {
  privacy: "/studio/settings",
  terms: "#pricing",
  "acceptable-use": "/support#report-content",
} as const;

export function AboutContent({ copy, home }: { copy: PublicCopy["pages"]["about"]; home: Home }) {
  return (
    <>
      <header className={`${styles.container} ${styles.hero} ${styles.aboutHero}`}>
        <div>
          <p className={styles.eyebrow}>{copy.title}</p>
          <h1 className={styles.title}>{copy.heading}</h1>
          <p className={styles.introduction}>{copy.introduction}</p>
          <div className={styles.actions}>
            <a className={landing.heroAction} href={`${home}/sign-up`}>
              {copy.start} <span aria-hidden="true">→</span>
            </a>
            <a className={styles.textLink} href={`${home}#example`}>{copy.example}</a>
          </div>
        </div>
        <figure className={styles.featureImage}>
          <Image alt={copy.imageAlt} fetchPriority="high" loading="eager" priority sizes="(max-width: 48rem) 94vw, (max-width: 88rem) 48vw, 640px" src={editTable} />
          <figcaption>{copy.imageCaption}</figcaption>
        </figure>
      </header>

      <section aria-labelledby="about-workflow" className={styles.aboutWorkflow}>
        <div className={styles.container}>
          <h2 className={styles.sectionTitle} id="about-workflow">{copy.workflowTitle}</h2>
          <div className={styles.workflowGrid}>
            {copy.steps.map(({ heading, body }) => (
              <div key={heading}>
                <h3>{heading}</h3>
                <p>{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

export function SupportContent({ copy, home }: { copy: PublicCopy["pages"]["support"]; home: Home }) {
  return (
    <div className={styles.container}>
      <header className={styles.hero}>
        <p className={styles.eyebrow}>{copy.title}</p>
        <h1 className={styles.title}>{copy.heading}</h1>
        <p className={styles.introduction}>{copy.introduction}</p>
      </header>
      <ul className={styles.supportGrid} role="list">
        {supportTopics.map(({ id, path }) => {
          const { heading, body, action } = copy.topics[id];
          return (
            <li key={id}>
              <h2>{heading}</h2>
              <p>{body}</p>
              <a className={styles.textLink} href={`${home}${path}`}>{action} <span aria-hidden="true">→</span></a>
            </li>
          );
        })}
      </ul>

      <div className={styles.supportDetails}>
        <section aria-labelledby="support-questions">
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

        <section aria-labelledby="report-content-title" className={styles.report} id="report-content">
          <h2 id="report-content-title">{copy.reportTitle}</h2>
          <p>{copy.reportBody}</p>
          <a className={styles.textLink} href={`${home}/acceptable-use`}>{copy.reportPolicy} <span aria-hidden="true">→</span></a>
        </section>
      </div>
    </div>
  );
}

export function PolicyContent({
  page, copy, home,
}: { page: keyof typeof policyPaths; copy: PublicCopy; home: Home }) {
  const policy = copy.pages[page];
  const sections = Object.entries(policy.sections);
  return (
    <>
      <header className={`${styles.container} ${styles.hero} ${styles.policyHero}`}>
        <p className={styles.eyebrow}>{copy.draft}</p>
        <h1 className={styles.title}>{policy.heading}</h1>
        <p className={styles.introduction}>{policy.introduction}</p>
      </header>
      <div className={styles.policySurface}>
        <div className={`${styles.container} ${styles.policyLayout}`}>
          <nav aria-labelledby="policy-index-title" className={styles.policyIndex}>
            <p id="policy-index-title">{copy.onThisPage}</p>
            <ul role="list">
              {sections.map(([id, { heading }]) => <li key={id}><a href={`#${id}`}>{heading}</a></li>)}
            </ul>
          </nav>

          <div className={styles.policyArticle}>
            {sections.map(([id, { heading, body }]) => (
              <section aria-labelledby={`${id}-heading`} id={id} key={id} tabIndex={-1}>
                <h2 id={`${id}-heading`}>{heading}</h2>
                <p>{body}</p>
              </section>
            ))}
            <a className={styles.textLink} href={`${home}${policyPaths[page]}`}>
              {policy.action} <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
      </div>
    </>
  );
}
