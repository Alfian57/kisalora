import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { Icon, type IconName } from "@/app/studio-icon";
import styles from "./admin.module.css";

export function AdminHeading({ title, description, icon, action, headingRef }: {
  title: string;
  description?: string;
  icon: IconName;
  action?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return <header className={styles.pageHeading}>
    <span className={styles.headingIcon} aria-hidden="true"><Icon name={icon} size={20} /></span>
    <div className={styles.headingBody}>
      <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h1>
      {description && <p>{description}</p>}
    </div>
    {action && <div className={styles.headingAction}>{action}</div>}
  </header>;
}

type EmptyIcon = Extract<IconName, "search" | "folder" | "archive" | "clock" | "script" | "wallet" | "users" | "warning" | "chat" | "ticket" | "tag" | "refresh" | "sliders">;

export function AdminEmpty({ icon, title, description, compact }: {
  icon: EmptyIcon;
  title: string;
  description?: string;
  compact?: boolean;
}) {
  return <div className={styles.empty} data-compact={compact || undefined}>
    <Icon name={icon} size={compact ? 20 : 28} />
    <p className={styles.emptyTitle}>{title}</p>
    {description && <p className={styles.emptyDescription}>{description}</p>}
  </div>;
}

export function AdminStatus({ children, tone = "neutral" }: {
  children: ReactNode;
  tone?: "success" | "warning" | "danger" | "neutral";
}) {
  return (
    <span className={styles.statusText} data-tone={tone}>
      <span className={styles.statusDot} aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}

export function AdminNumberInput({ unit, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { unit: string }) {
  return <span className={styles.unitField}>
    <input {...props} type="number" />
    <span className={styles.inputUnit}>{unit}</span>
  </span>;
}
