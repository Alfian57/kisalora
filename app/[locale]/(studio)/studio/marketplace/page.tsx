import { getLocale, getMessages } from "next-intl/server";
import { requireAccount } from "@/lib/auth/session";
import {
  listMarketplaceListings,
  listUserMarketplaceData,
} from "@/modules/marketplace/service";
import styles from "@/app/workspace.module.css";
import { MarketplaceStudio } from "./marketplace-studio";

export const instant = false;

export default async function StudioMarketplacePage() {
  const [locale, { marketplace: copy }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAccount(locale);
  const [listings, mine] = await Promise.all([
    listMarketplaceListings({}, account.id),
    listUserMarketplaceData(account.id),
  ]);

  return (
    <>
      <h1 className={styles.title}>{copy.title}</h1>
      <p className={styles.intro}>{copy.subtitle}</p>
      <MarketplaceStudio
        copy={copy}
        locale={locale}
        listings={listings}
        personalTemplates={mine.personalTemplates}
        myListings={mine.myListings}
      />
    </>
  );
}
