import type { ReactNode } from "react";
import { Icon, type IconName } from "@/app/studio-icon";
import css from "./studio-hub-ui.module.css";

export function StudioHubHeader({ title, description, actions }: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className={css.header}>
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className={css.actions}>{actions}</div>}
    </header>
  );
}

export function StudioHubEmpty({ icon, title, description, action, embedded = false, headingLevel = 2 }: {
  icon: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
  embedded?: boolean;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <div className={css.empty} data-embedded={embedded || undefined}>
      <Icon name={icon} size={24} className={css.emptyIcon} />
      <div className={css.emptyCopy}>
        <Heading>{title}</Heading>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}
