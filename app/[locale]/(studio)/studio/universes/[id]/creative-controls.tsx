"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";
import { requestError } from "../../studio-actions";

type Field = {
  name: string;
  label: string;
  optional?: boolean;
} & (
  | { kind: "text" | "textarea"; max: number; initial?: string }
  | { kind: "duration"; initial?: number }
  | { kind: "reference"; options: { value: string; label: string }[]; initial?: string }
);

type Copy = Pick<typeof messages.creative, "busy" | "saved" | "failed" | "noReference" | "planLimit" | "validation" | "fieldPlaceholder">;
const resultData = z.object({ data: z.unknown() });

async function failure(response: Response, copy: Copy) {
  const code = await requestError(response);
  if (code === "PLAN_LIMIT_REACHED") return { message: copy.planLimit, isValidation: false };
  if (code === "VALIDATION_ERROR" || code === "INVALID_REFERENCE") return { message: copy.validation, isValidation: true };
  return { message: copy.failed, isValidation: false };
}

export function CreativeForm({ copy, fields, label, path, edit, extra }: {
  copy: Copy;
  fields: Field[];
  label: string;
  path: string;
  edit?: { revision: number; conflict: string };
  extra?: Record<string, string>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = Object.fromEntries(fields.map((field) => {
      const value = String(data.get(field.name) ?? "");
      if (field.kind === "duration") return [field.name, Math.round(Number(value) * 1000)];
      if (field.kind === "reference") return [field.name, value || null];
      return [field.name, value];
    }));
    const body = { ...values, ...extra, ...(edit && { revision: edit.revision }) };
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, {
        method: edit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        if (response.status === 409 && edit) {
          notifyError(edit.conflict);
        } else {
          const result = await failure(response, copy);
          if (result.isValidation) setError(result.message);
          else notifyError(result.message);
        }
        return;
      }
      if (!edit) form.reset();
      notifySuccess(copy.saved);
      router.refresh();
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      {fields.map((field) => (
        <label key={field.name}><FieldCaption required={!field.optional}>{field.label}</FieldCaption>
          {field.kind === "reference" ? (
            <select disabled={busy} defaultValue={field.initial ?? ""} name={field.name} required={!field.optional}>
              <option value="">{copy.noReference}</option>
              {field.options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          ) : field.kind === "textarea" ? (
            <textarea disabled={busy} defaultValue={field.initial} maxLength={field.max} name={field.name} placeholder={copy.fieldPlaceholder.replace("{field}", field.label.toLocaleLowerCase())} required={!field.optional} />
          ) : field.kind === "duration" ? (
            <input disabled={busy} defaultValue={field.initial ?? 5} min={0.1} max={60} name={field.name} placeholder="5" required step={0.1} type="number" />
          ) : <input disabled={busy} defaultValue={field.initial} maxLength={field.max} name={field.name} placeholder={copy.fieldPlaceholder.replace("{field}", field.label.toLocaleLowerCase())} required={!field.optional} />}
        </label>
      ))}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button className={styles.primary} disabled={busy} type="submit">{busy ? copy.busy : label}</button>
    </form>
  );
}

export function CreativeAction({ copy, file, label, path, payload }: {
  copy: Copy;
  file?: string;
  payload?: Record<string, string>;
  label: string;
  path: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      const response = await fetch(path, { method: "POST", ...(payload && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }) });
      if (!response.ok) {
        notifyError((await failure(response, copy)).message);
        return;
      }
      if (file) {
        const result = resultData.parse(await response.json());
        const url = URL.createObjectURL(new Blob([JSON.stringify(result.data, null, 2)], {
          type: "application/json",
        }));
        const download = document.createElement("a");
        download.href = url;
        download.download = file;
        download.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        router.refresh();
      }
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className={styles.secondary} disabled={busy} onClick={submit} type="button">{busy ? copy.busy : label}</button>
    </div>
  );
}
