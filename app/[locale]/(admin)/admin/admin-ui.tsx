import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { Icon, type IconName } from "@/app/studio-icon";
import styles from "./admin.module.css";

export function AdminHeading({ title, description, action, headingRef }: {
  title: string;
  description?: string;
  icon?: IconName;
  action?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <header className={styles.pageHeading}>
      <div className={styles.headingBody}>
        <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className={styles.headingAction}>{action}</div>}
    </header>
  );
}

type EmptyIcon = Extract<
  IconName,
  "search" | "folder" | "archive" | "clock" | "script" | "wallet" | "users" | "warning" | "chat" | "ticket" | "tag" | "refresh" | "sliders" | "lock" | "layers"
>;

export function AdminEmpty({ icon, title, description, action, compact }: {
  icon: EmptyIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={styles.empty} data-compact={compact || undefined}>
      <Icon name={icon} size={compact ? 20 : 26} />
      <p className={styles.emptyTitle}>{title}</p>
      {description && <p className={styles.emptyDescription}>{description}</p>}
      {action}
    </div>
  );
}

export function AdminStatus({ children, tone = "neutral" }: {
  children: ReactNode;
  tone?: "success" | "warning" | "danger" | "neutral";
}) {
  return (
    <span className={styles.statusText} data-tone={tone}>
      {children}
    </span>
  );
}

export function AdminNumberInput({ unit, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { unit: string }) {
  return (
    <span className={styles.unitField}>
      <input {...props} placeholder={props.placeholder ?? String(props.min ?? 0)} type="number" />
      <span className={styles.inputUnit}>{unit}</span>
    </span>
  );
}
