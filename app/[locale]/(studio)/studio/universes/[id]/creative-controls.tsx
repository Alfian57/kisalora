"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";
import { requestError } from "../../studio-actions";

type Field = {
  name: string;
  label: string;
  optional?: boolean;
} & (
  | { kind: "text" | "textarea"; max: number; initial?: string }
  | { kind: "duration" }
  | { kind: "reference"; options: { value: string; label: string }[]; initial?: string }
);

type Copy = Pick<typeof messages.creative, "busy" | "saved" | "failed" | "noReference" | "planLimit" | "validation">;
const resultData = z.object({ data: z.unknown() });

async function failure(response: Response, copy: Copy) {
  const code = await requestError(response);
  if (code === "PLAN_LIMIT_REACHED") return copy.planLimit;
  if (code === "VALIDATION_ERROR" || code === "INVALID_REFERENCE") return copy.validation;
  return copy.failed;
}

export function CreativeForm({ copy, fields, label, path }: {
  copy: Copy;
  fields: Field[];
  label: string;
  path: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = Object.fromEntries(fields.map((field) => {
      const value = String(data.get(field.name) ?? "");
      if (field.kind === "duration") return [field.name, Math.round(Number(value) * 1000)];
      if (field.kind === "reference") return [field.name, value || null];
      return [field.name, value];
    }));
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        setError(await failure(response, copy));
        return;
      }
      form.reset();
      setStatus(copy.saved);
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      {fields.map((field) => (
        <label key={field.name}>{field.label}
          {field.kind === "reference" ? (
            <select defaultValue={field.initial ?? ""} name={field.name} required={!field.optional}>
              <option value="">{copy.noReference}</option>
              {field.options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          ) : field.kind === "textarea" ? (
            <textarea defaultValue={field.initial} maxLength={field.max} name={field.name} required={!field.optional} />
          ) : field.kind === "duration" ? (
            <input defaultValue={5} min={0.1} max={60} name={field.name} required step={0.1} type="number" />
          ) : <input defaultValue={field.initial} maxLength={field.max} name={field.name} required={!field.optional} />}
        </label>
      ))}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <button className={styles.primary} disabled={busy} type="submit">{busy ? copy.busy : label}</button>
    </form>
  );
}

export function CreativeAction({ copy, file, label, path }: {
  copy: Copy;
  file?: string;
  label: string;
  path: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, { method: "POST" });
      if (!response.ok) {
        setError(await failure(response, copy));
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
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className={styles.secondary} disabled={busy} onClick={submit} type="button">{busy ? copy.busy : label}</button>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  );
}
