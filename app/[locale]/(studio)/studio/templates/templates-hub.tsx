"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { useClientPagination } from "@/app/use-client-pagination";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import ui from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import type { Locale } from "@/i18n/routing";
import { templateCategories, type TemplateCategory, type TemplateSummary } from "@/modules/universe/template-contracts";
import { requestError } from "../studio-actions";
import { ImportPortableCard } from "../universes/new/import-portable-card";
import { UniverseCreateDialog } from "../universe-create-dialog";
import type { AvailableTemplates } from "../universe-form";
import hubStyles from "../hub/hub.module.css";
import { StudioHubEmpty } from "../hub/studio-hub-ui";
import css from "./templates.module.css";

type CreateSelection =
  | { kind: "blank" }
  | { kind: "verdant" }
  | { kind: "custom"; template: TemplateSummary };

type OfficialEntry =
  | { kind: "blank"; key: string }
  | { kind: "verdant"; key: string }
  | { kind: "custom"; key: string; template: TemplateSummary };

const builtinTemplateCategorySet = new Set<string>(templateCategories);

function categoryLabel(t: ReturnType<typeof useTranslations<"templates">>, category: string): string {
  return builtinTemplateCategorySet.has(category) ? t(`categories.${category}` as Parameters<typeof t>[0]) : category;
}

export function TemplatesHub({ initial, studioCopy, locale, portableImportCopy }: {
  initial: AvailableTemplates;
  studioCopy: typeof messages.studio;
  locale: Locale;
  portableImportCopy?: typeof messages.portableImport;
}) {
  const router = useRouter();
  const t = useTranslations("templates");
  const [personal, setPersonal] = useState(initial.personal);
  const [createPick, setCreatePick] = useState<CreateSelection | null>(null);
  const [editing, setEditing] = useState<TemplateSummary | null>(null);
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);
  const [busy, setBusy] = useState(false);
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

  async function confirmDelete() {
    if (!deleting || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/templates/${deleting.id}`, { method: "DELETE" });
      if (!response.ok) {
        setError(t("failed"));
        return;
      }
      setPersonal((prev) => prev.filter((item) => item.id !== deleting.id));
      setDeleting(null);
      notifySuccess(t("deleted"));
      router.refresh();
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const allAvailable: AvailableTemplates = { personal, global: initial.global };
  const officialEntries = useMemo<OfficialEntry[]>(
    () => [
      { kind: "blank", key: "builtin-blank" },
      { kind: "verdant", key: "builtin-verdant" },
      ...initial.global.map((template): OfficialEntry => ({
        kind: "custom",
        key: template.id,
        template,
      })),
    ],
    [initial.global],
  );
  const personalPage = useClientPagination(personal, 9, "myPage");
  const officialPage = useClientPagination(officialEntries, 9, "page");

  return (
    <div className={css.page}>
      <header className={css.hero}>
        <div className={css.heroCopy}>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
        {portableImportCopy && (
          <ImportPortableCard
            copy={portableImportCopy}
            locale={locale}
            presentation="dialog"
            triggerClassName={hubStyles.primary}
          />
        )}
      </header>

      <section className={css.section}>
        <div className={css.sectionHeader}>
          <h2>{t("myTemplates")} <span className={css.countMuted}>· {personal.length}</span></h2>
        </div>
        {personal.length ? (
          <>
            <div className={css.grid}>
              {personalPage.items.map((item) => (
                <article key={item.id} className={css.card}>
                  <div className={css.cardBody}>
                    <div className={css.cardTop}>
                      <h3>{item.name}</h3>
                      <span className={css.categoryTag}>{categoryLabel(t, item.category)}</span>
                    </div>
                    {item.description && <p className={css.desc}>{item.description}</p>}
                    <p className={css.statsLine}>
                      {[
                        t("statsCharacters", { count: item.stats.characters }),
                        t("statsRelationships", { count: item.stats.relationships }),
                        t("statsWorld", { count: item.stats.locations + item.stats.worldRecords }),
                        t("statsStories", { count: item.stats.stories }),
                        t("statsAssets", { count: item.stats.assets }),
                      ].join(" · ")}
                    </p>
                  </div>
                  <div className={css.cardActions}>
                    {item.canEdit !== false && <><button type="button" className={css.iconBtn} onClick={() => setEditing(item)}>
                      <Icon name="edit" size={14} />{t("edit")}
                    </button>
                    <button type="button" className={`${css.iconBtn} ${css.dangerBtn}`} onClick={() => { setError(""); setDeleting(item); }}>
                      <Icon name="trash" size={14} />{t("delete")}
                    </button>
                    </>}
                    <button type="button" className={ui.primary} onClick={() => setCreatePick({ kind: "custom", template: item })}>
                      <Icon name="plus" size={15} />{t("useTemplate")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
            <StudioPagination
              local
              paramName="myPage"
              page={personalPage.pagination.page}
              totalPages={personalPage.pagination.totalPages}
              total={personalPage.pagination.total}
              pageSize={personalPage.pagination.pageSize}
              itemCount={personalPage.items.length}
            />
          </>
        ) : (
          <StudioHubEmpty icon="copy" headingLevel={3} title={t("emptyPersonalTitle")} description={t("emptyPersonalBody")} />
        )}
      </section>

      <section className={css.section}>
        <div className={css.sectionHeader}>
          <h2>{t("officialTemplates")} <span className={css.countMuted}>· {officialEntries.length}</span></h2>
        </div>
        <div className={css.grid}>
          {officialPage.items.map((entry) => {
            if (entry.kind === "blank") {
              return (
                <article key={entry.key} className={css.card}>
                  <div className={css.cardBody}>
                    <div className={css.cardTop}>
                      <h3>{t("blankTitle")}</h3>
                      <span className={css.builtInLabel}>{t("builtInGroup")}</span>
                    </div>
                    <p className={css.desc}>{t("blankDescription")}</p>
                  </div>
                  <div className={css.cardActions}>
                    <button type="button" className={ui.primary} onClick={() => setCreatePick({ kind: "blank" })}>
                      <Icon name="plus" size={15} />{t("useTemplate")}
                    </button>
                  </div>
                </article>
              );
            }
            if (entry.kind === "verdant") {
              return (
                <article key={entry.key} className={css.card}>
                  <div className={css.cardBody}>
                    <div className={css.cardTop}>
                      <h3>{t("verdantTitle")}</h3>
                      <span className={css.builtInLabel}>{t("builtInGroup")}</span>
                    </div>
                    <p className={css.desc}>{t("verdantDescription")}</p>
                  </div>
                  <div className={css.cardActions}>
                    <button type="button" className={ui.primary} onClick={() => setCreatePick({ kind: "verdant" })}>
                      <Icon name="plus" size={15} />{t("useTemplate")}
                    </button>
                  </div>
                </article>
              );
            }
            const item = entry.template;
            return (
              <article key={entry.key} className={css.card}>
                <div className={css.cardBody}>
                  <div className={css.cardTop}>
                    <h3>{item.name}</h3>
                    <span className={css.categoryTag}>{categoryLabel(t, item.category)}</span>
                  </div>
                  {item.description && <p className={css.desc}>{item.description}</p>}
                  <p className={css.statsLine}>
                    {[
                      t("statsCharacters", { count: item.stats.characters }),
                      t("statsWorld", { count: item.stats.locations + item.stats.worldRecords }),
                      t("statsStories", { count: item.stats.stories }),
                      t("statsAssets", { count: item.stats.assets }),
                    ].join(" · ")}
                  </p>
                </div>
                <div className={css.cardActions}>
                  <button type="button" className={ui.primary} onClick={() => setCreatePick({ kind: "custom", template: item })}>
                    <Icon name="plus" size={15} />{t("useTemplate")}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
        <StudioPagination
          local
          paramName="page"
          page={officialPage.pagination.page}
          totalPages={officialPage.pagination.totalPages}
          total={officialPage.pagination.total}
          pageSize={officialPage.pagination.pageSize}
          itemCount={officialPage.items.length}
        />
      </section>

      {createPick && (
        <UniverseCreateDialog
          open
          copy={studioCopy}
          templates={allAvailable}
          template={createPick.kind === "verdant" ? "verdant" : undefined}
          templateId={createPick.kind === "custom" ? createPick.template.id : undefined}
          presetName={createPick.kind === "custom" ? createPick.template.name : undefined}
          onClose={() => setCreatePick(null)}
        />
      )}

      {editing && (
        <EditTemplateDialog
          key={`${editing.id}-${editing.revision}`}
          template={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setPersonal((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
            setEditing(null);
            notifySuccess(t("updated"));
            router.refresh();
          }}
        />
      )}

      <WorkspaceDialog
        ref={deleteDialogRef}
        busy={busy}
        title={t("deleteDialogTitle")}
        description={deleting ? t("deleteDialogBody", { name: deleting.name }) : undefined}
        onClose={() => setDeleting(null)}
      >
        {error && <p className={dialogStyles.error} role="alert">{error}</p>}
        <div className={dialogStyles.actions}>
          <button type="button" className={ui.secondary} onClick={() => setDeleting(null)} disabled={busy}>{t("cancel")}</button>
          <button type="button" className={dialogStyles.destructive} onClick={confirmDelete} disabled={busy}>{t("delete")}</button>
        </div>
      </WorkspaceDialog>
    </div>
  );
}

function EditTemplateDialog({ template, onClose, onSaved }: {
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
      const response = await fetch(`/api/v1/templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: template.revision,
          name: name.trim(),
          description: description.trim(),
          genre: genre.trim(),
          category,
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
        <div className={dialogStyles.cols3}>
          <label>
            <FieldCaption required>{t("name")}</FieldCaption>
            <input required placeholder={t("namePlaceholder")} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </label>
          <label>
            <FieldCaption>{t("genre")}</FieldCaption>
            <input placeholder={t("genrePlaceholder")} maxLength={80} value={genre} onChange={(e) => setGenre(e.target.value)} disabled={busy} />
          </label>
          <label>
            <FieldCaption required>{t("category")}</FieldCaption>
            <select required value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory)} disabled={busy}>
              {templateCategories.map((cat) => (
                <option key={cat} value={cat}>{t(`categories.${cat}`)}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          <FieldCaption>{t("description")}</FieldCaption>
          <textarea rows={3} placeholder={t("descriptionPlaceholder")} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} />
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
