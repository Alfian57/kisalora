"use client";

import { useTranslations } from "next-intl";
import { useBrowseUrl } from "./browse-url";
import { Icon } from "./studio-icon";
import { Tooltip } from "./studio-tooltip";
import css from "./browse-layout-toggle.module.css";

export function BrowseLayoutToggle() {
  const t = useTranslations("hub");
  const { params, pushLocal } = useBrowseUrl();
  const layout = params.get("layout") === "list" ? "list" : "grid";

  return (
    <div className={css.toggle} role="group" aria-label={t("layout")}>
      {(["grid", "list"] as const).map((mode) => (
        <Tooltip key={mode} content={t(mode)} side="bottom">
          <button type="button" aria-label={t(mode)} aria-pressed={layout === mode}
            onClick={() => pushLocal({ layout: mode })}>
            <Icon name={mode} size={16} />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
