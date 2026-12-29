"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { z } from "zod";
import { Icon, type IconName } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../../studio-actions";
import css from "./production.module.css";

export type Option = { value: string; label: string };
export const mediaPath = (id: string) => `/api/v1/assets/${id}/content`;

export function Still({ id, alt, icon = "image", size = 24 }: { id?: string | null; alt: string; icon?: IconName; size?: number }) {
  return id ? <Image src={mediaPath(id)} alt={alt} fill unoptimized /> : <Icon name={icon} size={size} />;
}

export function Field({ name, title, value, max = 400, multiline, required, number, options, disabled, pattern }: {
  name: string; title: string; value?: string | number | null; max?: number; multiline?: boolean; required?: boolean;
  number?: number; options?: Option[]; disabled?: boolean; pattern?: string;
}) {
  const t = useTranslations("creative");
  const attrs = { name, required, defaultValue: value ?? "", disabled };
  const placeholder = number !== undefined ? String(number) : t("fieldPlaceholder", { field: title.toLocaleLowerCase() });
  return <label>
    <FieldCaption required={required}>{title}</FieldCaption>
    {options ? <select {...attrs}>
      <option value="" disabled={required}>{required ? t("selectPlaceholder", { field: title.toLocaleLowerCase() }) : t("noReference")}</option>
      {options.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}
    </select> : multiline ? <textarea rows={3} maxLength={max} placeholder={placeholder} {...attrs} />
      : number !== undefined ? <input type="number" min={number} max={max} placeholder={placeholder} {...attrs} />
        : <input maxLength={max} pattern={pattern} placeholder={placeholder} {...attrs} />}
  </label>;
}

const result = z.object({ data: z.object({ id: z.string().optional(), versionId: z.string().optional() }) });
type Saved = z.output<typeof result>["data"];
export const read = (data: FormData, key: string) => String(data.get(key) ?? "");

export function useSave() {
  const router = useRouter();
  const t = useTranslations("production");
  const copy = useTranslations("creative");
  const editor = useTranslations("storyEditor");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(
    path: string,
    body: object,
    method: "POST" | "PATCH" = "POST",
    done?: (saved: Saved) => void,
    options?: { silentSuccess?: boolean; onError?: (message: string) => void },
  ) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        const code = await requestError(response);
        const msg = code === "DUPLICATE_EPISODE" ? t("duplicate") : code === "DIALOGUE_OUT_OF_RANGE" ? t("outside")
          : code === "PLAN_LIMIT_REACHED" ? copy("planLimit") : response.status === 409 ? editor("conflict")
            : code === "INVALID_REFERENCE" ? t("invalid") : response.status === 400 ? copy("validation") : copy("failed");
        setError(msg);
        options?.onError?.(msg);
        return false;
      }
      const { data } = result.parse(await response.json());
      done?.(data);
      if (!options?.silentSuccess) notifySuccess(copy("saved"));
      router.refresh();
      return true;
    } catch {
      const msg = copy("failed");
      setError(msg);
      options?.onError?.(msg);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save };
}

export function EditForm({ path, method, body, children, label, readOnly, done, actions, secondaryAction, footerRef, onBusyChange, className }: {
  path: string; method?: "POST" | "PATCH"; body: (form: FormData) => object; children: ReactNode;
  label?: string; readOnly?: boolean; done?: (saved: Saved) => void; actions?: ReactNode; secondaryAction?: ReactNode;
  footerRef?: RefObject<HTMLDivElement | null>; onBusyChange?: (busy: boolean) => void; className?: string;
}) {
  const { save, busy, error } = useSave();
  const t = useTranslations("production");
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || busy) return;
    onBusyChange?.(true);
    const form = event.currentTarget;
    void save(path, body(new FormData(form)), method, (saved) => {
      setDirty(false);
      done?.(saved);
    });
  }
  return <form className={className ?? css.stack} onSubmit={submit} onChange={() => setDirty(true)}>
    <fieldset disabled={busy || readOnly} className={css.stack}>{children}</fieldset>
    {!readOnly && <div ref={footerRef} className={css.tight}>
      {error && <p className={css.bad} role="alert">{error}</p>}
      {dirty && <small role="status">{t("dirty")}</small>}
      <div className={`${css.row} ${css.formActions}`}>
        {secondaryAction}
        <button type="submit" className={css.primary} disabled={busy}><Icon name={label ? "plus" : "save"} size={15} />{label ?? t("save")}</button>
        {!dirty && actions}
      </div>
    </div>}
  </form>;
}

export function Rows<T>({ name, items, add, max, children }: {
  name: string; items: T[]; add: string; max: number;
  children: (item: T | undefined, key: string) => ReactNode;
}) {
  const [keys, setKeys] = useState(() => items.map((_, i) => String(i)));
  const t = useTranslations("production");
  return <div className={css.stack}>
    {keys.map((key, index) => <div className={css.tight} key={key}>
      <input type="hidden" name={name} value={key} />
      <div className={css.row}><strong>{index + 1}</strong>
        <button type="button" className={css.tab} onClick={() => setKeys(keys.filter((value) => value !== key))}>
          <Icon name="close" size={14} />{t("remove")}
        </button>
      </div>
      {children(items[Number(key)], name + key)}
    </div>)}
    {keys.length < max && <button type="button" className={css.btn} onClick={() => setKeys([...keys, crypto.randomUUID()])}><Icon name="plus" size={15} />{add}</button>}
  </div>;
}

export function values(data: FormData, name: string, fields: string[]) {
  return data.getAll(name).map((key) => Object.fromEntries(fields.map((field) => {
    const value = read(data, name + key + field);
    return [field, field.endsWith("Id") ? value || null : value];
  })));
}
