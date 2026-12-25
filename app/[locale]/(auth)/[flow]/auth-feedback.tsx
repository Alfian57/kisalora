import type { ReactNode } from "react";
import { Icon } from "@/app/studio-icon";
import styles from "./auth.module.css";

export function AuthFeedback({ children, tone }: { children: ReactNode; tone: "error" | "success" }) {
  return <p className={styles.feedback} data-tone={tone} role={tone === "error" ? "alert" : "status"}>
    <Icon name={tone === "error" ? "warning" : "check"} size={17} />
    <span>{children}</span>
  </p>;
}
