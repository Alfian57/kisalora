import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import styles from "./editor.module.css";

export function Tool({ name, label, active, text, children, size = 16, ...props }: {
  name: IconName; label: string; active?: boolean; text?: boolean; size?: number;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={active} {...props}>
      <Icon name={name} size={size} />
      {text && <span>{label}</span>}{children}
    </button>
  );
}

export function Modal({ title, close, busy = false, children }: {
  title: string; close: () => void; busy?: boolean; children: ReactNode;
}) {
  const t = useTranslations("editor");
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} className={styles.modal} aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
      <header className={styles.row}>
        <h2 id={heading}>{title}</h2>
        <Tool name="close" label={t("close")} onClick={close} disabled={busy} />
      </header>
      {children}
    </dialog>
  );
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
