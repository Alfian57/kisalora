"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";
import { requestError } from "./studio-actions";

const created = z.object({ data: z.object({ id: z.uuid() }) });

type Draft = {
  id: string;
  name: string;
  description: string;
  genre: string;
  projectLanguage: string;
  revision: number;
};

export function UniverseForm({ copy, defaultLanguage, destination, universe }: {
  copy: typeof messages.studio;
  defaultLanguage: string;
  destination: string;
  universe?: Draft;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");

    try {
      const response = await fetch(universe ? `/api/v1/universes/${universe.id}` : "/api/v1/universes", {
        method: universe ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fields.get("name"),
          description: fields.get("description"),
          genre: fields.get("genre"),
          projectLanguage: fields.get("language"),
          ...(universe ? { revision: universe.revision } : { template: fields.get("template") }),
        }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        if (code === "VALIDATION_ERROR") {
          setError(copy.validation);
        } else if (code === "PLAN_LIMIT_REACHED") {
          notifyError(copy.planLimit);
        } else if (code === "UNAUTHENTICATED") {
          notifyError(copy.unauthenticated);
        } else if (code === "NOT_FOUND") {
          notifyError(copy.notFound);
        } else if (code === "REVISION_CONFLICT") {
          notifyError(copy.conflict);
        } else {
          notifyError(copy.unavailable);
        }
        return;
      }
      const result = created.parse(await response.json());
      if (!universe) {
        router.push(`${destination}/${result.data.id}`);
      } else {
        notifySuccess(copy.saved);
      }
      router.refresh();
    } catch {
      notifyError(copy.unavailable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={save}>
      <label><FieldCaption required>{copy.name}</FieldCaption>
        <input defaultValue={universe?.name} maxLength={120} name="name" placeholder={copy.namePlaceholder} required />
      </label>
      <label><FieldCaption>{copy.descriptionField}</FieldCaption>
        <textarea defaultValue={universe?.description} maxLength={2000} name="description" placeholder={copy.descriptionPlaceholder} />
      </label>
      <label><FieldCaption>{copy.genre}</FieldCaption><input defaultValue={universe?.genre} maxLength={80} name="genre" placeholder={copy.genrePlaceholder} /></label>
      <label><FieldCaption required>{copy.language}</FieldCaption>
        <input defaultValue={universe?.projectLanguage ?? defaultLanguage} list="story-languages" maxLength={35} name="language" placeholder={copy.languagePlaceholder} required />
      </label>
      <datalist id="story-languages">
        <option value="en">{copy.english}</option>
        <option value="id">{copy.indonesian}</option>
      </datalist>
      {!universe && (
        <label><FieldCaption required>{copy.template}</FieldCaption>
          <select defaultValue="blank" name="template" required>
            <option value="blank">{copy.blank}</option>
            <option value="verdant">{copy.demo}</option>
          </select>
        </label>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button className={styles.primary} disabled={busy} type="submit">
        {busy ? copy.working : (universe ? copy.save : copy.create)}
      </button>
    </form>
  );
}
