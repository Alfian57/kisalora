"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import ui from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import { templateCategories, type TemplateCategory, type TemplateSummary } from "@/modules/universe/template-contracts";
import { requestError } from "../../(studio)/studio/studio-actions";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import adminStyles from "./admin.module.css";
import { AdminCreateTemplateDialog, type AdminSourceUniverse } from "./template-create-dialog";

export function AdminTemplatesConsole({ initialTemplates, sourceUniverses }: {
  initialTemplates: TemplateSummary[];
  sourceUniverses: AdminSourceUniverse[];
}) {
  const router = useRouter();
  const t = useTranslations("templates");
  const admin = useTranslations("admin");
  const [templates, setTemplates] = useState(initialTemplates);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<TemplateSummary | null>(null);
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = deleteDialogRef.current;
    if (!el) return;
    if (deleting) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [deleting]);

  async function togglePublish(item: TemplateSummary) {
    if (busyId) return;
    setBusyId(item.id);
    setError("");
    try {
      const response = await fetch(`/api/v1/admin/templates/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: item.revision, published: !item.published }),
      });
      if (!response.ok) {
        setError(response.status === 409 ? t("conflictError") : t("failed"));
        return;
      }
      const json = (await response.json()) as { data: TemplateSummary };
      setTemplates((prev) => prev.map((row) => (row.id === json.data.id ? json.data : row)));
      notifySuccess(t("updated"));
      router.refresh();
    } catch {
      setError(t("failed"));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleting || busyId) return;
    setBusyId(deleting.id);
    setError("");
    try {
      const response = await fetch(`/api/v1/admin/templates/${deleting.id}`, { method: "DELETE" });
      if (!response.ok) {
        setError(t("failed"));
        return;
      }
      setTemplates((prev) => prev.filter((row) => row.id !== deleting.id));
      setDeleting(null);
      notifySuccess(t("deleted"));
      router.refresh();
    } catch {
      setError(t("failed"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={adminStyles.pageStack}>
      <AdminHeading
        icon="copy"
        title={admin("templatesTitle")}
        description={t("adminSubtitle")}
        action={
          <button type="button" className={ui.primary} onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={16} />{t("adminCreate")}
          </button>
        }
      />

      {error && <p className={dialogStyles.error} role="alert">{error}</p>}

      {templates.length ? (
        <div className={adminStyles.templateGrid}>
          {templates.map((item) => (
            <article key={item.id} className={adminStyles.templateCard}>
              <div className={adminStyles.templateCardTop}>
                <h3>{item.name}</h3>
                <AdminStatus tone={item.published ? "success" : "warning"}>
                  {item.published ? t("published") : t("draft")}
                </AdminStatus>
              </div>
              {item.description && <p className={adminStyles.templateDesc}>{item.description}</p>}
              <div className={adminStyles.templateStatsLine}>
                <span>{templateCategories.includes(item.category as (typeof templateCategories)[number]) ? t(`categories.${item.category}` as Parameters<typeof t>[0]) : item.category}</span>
                <span aria-hidden="true">·</span>
                <span>{t("statsCharacters", { count: item.stats.characters })}</span>
                <span aria-hidden="true">·</span>
                <span>{t("statsWorld", { count: item.stats.locations + item.stats.worldRecords })}</span>
                <span aria-hidden="true">·</span>
                <span>{t("statsStories", { count: item.stats.stories })}</span>
                <span aria-hidden="true">·</span>
                <span>{t("statsAssets", { count: item.stats.assets })}</span>
              </div>
              <div className={adminStyles.templateCardActions}>
                <button type="button" className={ui.secondary} disabled={busyId === item.id} onClick={() => togglePublish(item)}>
                  <Icon name={item.published ? "eyeOff" : "eye"} size={14} />
                  {item.published ? t("unpublish") : t("publish")}
                </button>
                <button type="button" className={ui.secondary} disabled={busyId === item.id} onClick={() => setEditing(item)}>
                  <Icon name="edit" size={14} />{t("edit")}
                </button>
                <button type="button" className={ui.danger} disabled={busyId === item.id}
                  onClick={() => { setError(""); setDeleting(item); }}>
                  <Icon name="trash" size={14} />{t("delete")}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <AdminEmpty icon="folder" title={t("emptyGlobalAdmin")} description={t("adminSubtitle")} />
      )}

      {createOpen && (
        <AdminCreateTemplateDialog
          sourceUniverses={sourceUniverses}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            setTemplates((prev) => [created, ...prev]);
            setCreateOpen(false);
            notifySuccess(t("saved"));
            router.refresh();
          }}
        />
      )}

      {editing && (
        <AdminEditTemplateDialog
          key={`${editing.id}-${editing.revision}`}
          template={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setTemplates((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
            setEditing(null);
            notifySuccess(t("updated"));
            router.refresh();
          }}
        />
      )}

      <WorkspaceDialog
        ref={deleteDialogRef}
        busy={busyId === deleting?.id}
        title={t("deleteDialogTitle")}
        description={deleting ? t("deleteDialogBody", { name: deleting.name }) : undefined}
        onClose={() => setDeleting(null)}
      >
        <div className={dialogStyles.actions}>
          <button type="button" className={ui.secondary} onClick={() => setDeleting(null)} disabled={busyId === deleting?.id}>
            {t("cancel")}
          </button>
          <button type="button" className={dialogStyles.destructive} onClick={confirmDelete} disabled={busyId === deleting?.id}>
            {t("delete")}
          </button>
        </div>
      </WorkspaceDialog>
    </div>
  );
}

function AdminEditTemplateDialog({ template, onClose, onSaved }: {
  template: TemplateSummary;
  onClose: () => void;
  onSaved: (updated: TemplateSummary) => void;
}) {
  const t = useTranslations("templates");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description);
  const [genre, setGenre] = useState(template.genre);
  const [category, setCategory] = useState<TemplateCategory>(template.category);
  const [published, setPublished] = useState(template.published);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/admin/templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: template.revision,
          name: name.trim(),
          description: description.trim(),
          genre: genre.trim(),
          category,
          published,
        }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(response.status === 409 ? t("conflictError") : code === "VALIDATION_ERROR" ? t("validationError") : t("failed"));
        return;
      }
      const json = (await response.json()) as { data: TemplateSummary };
      onSaved(json.data);
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog ref={dialogRef} wide busy={busy} title={t("editDialogTitle")} onClose={onClose}>
      <form className={ui.form} onSubmit={submit} style={{ marginTop: "0.9rem" }}>
        <div className={dialogStyles.cols2}>
          <label>
            <FieldCaption required>{t("name")}</FieldCaption>
            <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </label>
          <label>
            <FieldCaption>{t("genre")}</FieldCaption>
            <input maxLength={80} value={genre} onChange={(e) => setGenre(e.target.value)} disabled={busy} />
          </label>
        </div>
        <div className={dialogStyles.cols2}>
          <label>
            <FieldCaption required>{t("category")}</FieldCaption>
            <select value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory)} disabled={busy}>
              {templateCategories.map((cat) => (
                <option key={cat} value={cat}>{t(`categories.${cat}`)}</option>
              ))}
            </select>
          </label>
          <label className={dialogStyles.check} style={{ marginBlockStart: "1.1rem" }}>
            <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} disabled={busy} />
            <span>{t("published")}</span>
          </label>
        </div>
        <label>
          <FieldCaption>{t("description")}</FieldCaption>
          <textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} />
        </label>
        {error && <p className={dialogStyles.error} role="alert">{error}</p>}
        <div className={dialogStyles.actions}>
          <button type="button" className={ui.secondary} onClick={onClose} disabled={busy}>{t("cancel")}</button>
          <button type="submit" className={ui.primary} disabled={busy}>
            <Icon name="save" size={15} />{t("saveChanges")}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
