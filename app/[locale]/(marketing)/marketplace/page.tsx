import Link from "next/link";
import { getLocale, getMessages } from "next-intl/server";
import { StudioPagination } from "@/app/studio-pagination";
import { getAccount } from "@/lib/auth/session";
import { parsePageParam } from "@/lib/pagination";
import { listMarketplaceListingsPage } from "@/modules/marketplace/service";
import styles from "@/app/workspace.module.css";

export const instant = false;

export default async function PublicMarketplacePage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const [locale, { marketplace: copy }] = await Promise.all([getLocale(), getMessages()]);
  const account = await getAccount().catch(() => null);
  const query = await searchParams;
  const page = parsePageParam(query.page, 1);
  const listingsPage = await listMarketplaceListingsPage({ page, limit: 24 }, account?.id ?? null);
  const listings = listingsPage.items;

  return (
    <main style={{ maxWidth: "72rem", margin: "0 auto", padding: "3rem 1.5rem", display: "grid", gap: "1.5rem" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 className={styles.title}>{copy.title}</h1>
          <p className={styles.intro}>{copy.subtitle}</p>
        </div>
        <Link className={styles.primary} href={`/${locale}/studio/marketplace`}>
          {copy.publishTitle}
        </Link>
      </header>

      {listings.length === 0 ? (
        <section className={styles.panel}>
          <p style={{ margin: 0, opacity: 0.8 }}>{copy.empty}</p>
        </section>
      ) : (
        <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fill, minmax(18rem, 1fr))" }}>
          {listings.map((item) => (
            <article key={item.id} className={styles.panel} style={{ display: "grid", gap: "0.5rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "center" }}>
                <strong>{item.title}</strong>
                <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                  {item.priceCredits === 0 ? copy.freeLabel : `${item.priceCredits} ${copy.creditsUnit}`}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: "0.86rem", opacity: 0.82 }}>{item.summary}</p>
              <small style={{ opacity: 0.72 }}>
                {item.sellerName} · {item.category}
              </small>
              <div style={{ marginTop: "0.25rem" }}>
                <Link className={styles.secondary} href={`/${locale}/studio/marketplace?listing=${item.id}#listing-${item.id}`}>
                  {item.owned ? copy.useTemplateButton : copy.purchaseButton}
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
      <StudioPagination
        page={listingsPage.page}
        totalPages={listingsPage.totalPages}
        total={listingsPage.total}
        pageSize={listingsPage.limit}
        itemCount={listings.length}
      />
    </main>
  );
}
