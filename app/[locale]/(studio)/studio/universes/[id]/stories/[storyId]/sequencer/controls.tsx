import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import { FieldCaption } from "@/app/form-fields";
import styles from "./editor.module.css";

export function Tool({ name, label, shortcut, description, active, text, children, size = 16, ...props }: {
  name: IconName; label: string; shortcut?: string; description?: string; active?: boolean; text?: boolean; size?: number;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const hasVisibleText = Boolean(text || children);
  return (
    <Tooltip content={label} shortcut={shortcut} description={description} wrapDisabled>
      <button type="button" aria-label={hasVisibleText ? undefined : label} aria-pressed={active} {...props}>
        {children && !text && <span className="sr-only">{label}: </span>}
        <Icon name={name} size={size} />
        {text && <span>{label}</span>}{children}
      </button>
    </Tooltip>
  );
}

export function Modal({ title, close, busy = false, wide, children }: {
  title: string; close: () => void; busy?: boolean; wide?: boolean; children: ReactNode;
}) {
  const t = useTranslations("editor");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return <WorkspaceDialog ref={dialog} className={styles.modal} title={title} busy={busy} wide={wide} onClose={close}
    headerAction={<Tool name="close" label={t("close")} onClick={() => dialog.current?.close()} disabled={busy} />}>
    {children}
  </WorkspaceDialog>;
}

export function NumberField({ label, value, change, min = 0, max, step = 0.001, suffix, slider = false, disabled }: {
  label: string; value: number; change: (next: number) => void; min?: number; max: number;
  step?: number; suffix?: string; slider?: boolean; disabled?: boolean;
}) {
  const [input, setInput] = useState<string | null>(null);
  const id = useId();
  const current = Number(value.toFixed(3));
  return (
    <div className={styles.numeric}>
      <label htmlFor={id}><FieldCaption required>{label}</FieldCaption></label>
      {slider && <input type="range" aria-label={label} min={min} max={max} step={step} disabled={disabled}
        value={current} onChange={(event) => change(event.currentTarget.valueAsNumber)} />}
      <div>
        <input type="number" id={id} min={min} max={max} step={step} disabled={disabled}
          placeholder={String(min)}
          value={input ?? current} onChange={(event) => setInput(event.target.value)}
          onBlur={(event) => {
            const n = event.currentTarget.valueAsNumber;
            if (input !== null && Number.isFinite(n) && n >= min && n <= max && n !== current) change(n);
            setInput(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
            if (event.key === "Escape") setInput(null);
          }} />
        {suffix && <span>{suffix}</span>}
      </div>
    </div>
  );
}
