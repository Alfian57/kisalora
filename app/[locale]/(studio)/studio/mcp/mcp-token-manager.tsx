"use client";

import { useState, type FormEvent } from "react";
import { z } from "zod";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { useClientPagination } from "@/app/use-client-pagination";
import dialogStyles from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { McpSetupTokenItem } from "@/modules/mcp/tokens";
import type { McpScope } from "@/modules/mcp/types";
import css from "./mcp-studio.module.css";
import { StudioHubEmpty } from "../hub/studio-hub-ui";

const createResponseSchema = z.object({
  data: z.object({
    token: z.string(),
    summary: z.object({
      id: z.string(),
      name: z.string(),
      tokenPrefix: z.string(),
      scopes: z.array(z.enum(["read", "write", "generate"])),
      expiresAt: z.string().nullable(),
      lastUsedAt: z.string().nullable(),
      revokedAt: z.string().nullable(),
      createdAt: z.string(),
    }),
  }),
});

const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    messageKey: z.string().optional(),
  }),
});

function getCreateErrorMessage(code: string | null, isId: boolean): string {
  switch (code) {
    case "TOKEN_LIMIT_REACHED":
      return isId
        ? "Maksimal 10 token aktif. Hapus token yang ada terlebih dahulu."
        : "Maximum 10 active tokens allowed. Delete an existing token first.";
    case "VALIDATION_ERROR":
      return isId
        ? "Periksa nama token, izin (scopes), dan masa berlaku."
        : "Check token name, scopes, and expiration settings.";
    case "MAINTENANCE":
      return isId
        ? "Pembuatan token sedang dijeda sementara untuk pemeliharaan."
        : "Token creation is temporarily paused for maintenance.";
    case "RATE_LIMITED":
      return isId
        ? "Terlalu banyak permintaan. Coba lagi sebentar lagi."
        : "Too many requests. Please try again shortly.";
    default:
      return isId ? "Gagal membuat personal token." : "Failed to create personal token.";
  }
}

export function isTokenActive(token: McpSetupTokenItem): boolean {
  if (token.revokedAt) return false;
  if (token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now()) return false;
  return true;
}

export function McpTokenManager({
  tokens,
  createOpen,
  onCreateOpenChange,
  selectedTokenId,
  locale,
  onCreated,
  onDeleted,
  onSelectToken,
}: {
  tokens: McpSetupTokenItem[];
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  selectedTokenId: string | null;
  locale: string;
  onCreated: (created: McpSetupTokenItem) => void;
  onDeleted: (id: string) => void;
  onSelectToken: (id: string) => void;
}) {
  const isId = locale === "id";
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<McpScope[]>(["read", "write"]);
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<McpSetupTokenItem | null>(null);

  function toggleScope(scope: McpScope) {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (busy || scopes.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/me/mcp-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          scopes,
          expiresInDays: expiresInDays === "never" ? null : Number(expiresInDays),
        }),
      });
      if (!response.ok) {
        const parsedError = errorResponseSchema.safeParse(await response.json().catch(() => null));
        const code = parsedError.success ? parsedError.data.error.code : null;
        const msg = getCreateErrorMessage(code, isId);
        setError(msg);
        notifyError(msg);
        return;
      }
      const parsed = createResponseSchema.parse(await response.json());
      const newItem: McpSetupTokenItem = {
        ...parsed.data.summary,
        tokenValue: parsed.data.token,
      };
      onCreated(newItem);
      setName("");
      onCreateOpenChange(false);
      notifySuccess(
        isId
          ? "Personal token dibuat dan langsung disisipkan ke command setup."
          : "Personal token created and auto-filled into setup commands.",
      );
    } catch {
      const msg = isId ? "Gagal membuat personal token." : "Failed to create personal token.";
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string): Promise<string | void> {
    try {
      const response = await fetch(`/api/v1/me/mcp-tokens/${id}`, { method: "DELETE" });
      if (!response.ok) {
        const msg = isId ? "Gagal mencabut personal token." : "Failed to revoke personal token.";
        notifyError(msg);
        return msg;
      }
      onDeleted(id);
      notifySuccess(isId ? "Personal token dicabut." : "Personal token revoked.");
    } catch {
      const msg = isId ? "Gagal mencabut personal token." : "Failed to revoke personal token.";
      notifyError(msg);
      return msg;
    }
  }

  async function copyRawToken(tokenValue: string) {
    try {
      await navigator.clipboard.writeText(tokenValue);
      notifySuccess(isId ? "Personal token disalin." : "Personal token copied.");
    } catch {
      notifyError(isId ? "Gagal menyalin token." : "Failed to copy token.");
    }
  }

  const activeCount = tokens.filter(isTokenActive).length;
  const pagedTokens = useClientPagination(tokens, 10);

  return (
    <section id="mcp-token-manager" className={css.tokenSection} aria-labelledby="mcp-tokens-heading">
      <header className={css.cardHeader}>
        <h2 id="mcp-tokens-heading" className={css.cardTitle}>
          {isId ? "Personal token" : "Personal tokens"}
        </h2>
        <div className={css.tokenHeaderActions}>
          <span className={css.tokenCount}>{activeCount}/10 {isId ? "aktif" : "active"}</span>

        </div>
      </header>

      <StudioActionDialog open={createOpen} onClose={() => {
        onCreateOpenChange(false);
        setError("");
        setName("");
        setScopes(["read", "write"]);
        setExpiresInDays("90");
      }} busy={busy} title={isId ? "Buat token" : "Create token"} wide>
        <form className={css.tokenForm} onSubmit={handleCreate}>
          <div className={css.formGrid}>
            <label className={css.field}>
              <FieldCaption required>{isId ? "Nama" : "Name"}</FieldCaption>
              <input
                required
                minLength={2}
                maxLength={80}
                disabled={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isId ? "Mis. Claude Code" : "e.g. Claude Code"}
              />
            </label>
            <label className={css.field}>
              <FieldCaption>{isId ? "Kedaluwarsa" : "Expires"}</FieldCaption>
              <select
                disabled={busy}
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
              >
                <option value="30">{isId ? "30 hari" : "30 days"}</option>
                <option value="90">{isId ? "90 hari" : "90 days"}</option>
                <option value="365">{isId ? "1 tahun" : "1 year"}</option>
                <option value="never">{isId ? "Tanpa batas" : "Never"}</option>
              </select>
            </label>
          </div>

          <fieldset className={css.scopeGroup}>
            <legend>{isId ? "Izin akses" : "Access permissions"}</legend>
            <div className={css.scopeList}>
              {(["read", "write", "generate"] as const).map((scope) => (
                <label key={scope} className={css.scopeOption}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={scopes.includes(scope)}
                    onChange={() => toggleScope(scope)}
                  />
                  <span>{scope === "read" ? (isId ? "Baca proyek" : "Read projects") : scope === "write" ? (isId ? "Edit konten" : "Edit content") : (isId ? "Generate AI" : "Run AI generation")}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {error && <p className={workspace.error} role="alert">{error}</p>}

          <div className={dialogStyles.actions}>
            <button type="button" className={workspace.secondary} disabled={busy} onClick={() => onCreateOpenChange(false)}>{isId ? "Batal" : "Cancel"}</button>
            <button type="submit" className={css.submitBtn} disabled={busy || scopes.length === 0}>
              <Icon name="plus" size={15} />
              <span>{busy ? (isId ? "Membuat…" : "Creating…") : (isId ? "Buat token" : "Create token")}</span>
            </button>
          </div>
        </form>
      </StudioActionDialog>

      <div className={css.tokenListWrap}>
        {tokens.length === 0 ? (
          <StudioHubEmpty headingLevel={3} icon="lock" title={isId ? "Belum ada token" : "No tokens yet"} description={isId ? "Buat token untuk memberikan akses kepada AI agent." : "Create a token to give an AI agent access."} />
        ) : (
          <>
            <div className={css.tokenList}>
              {pagedTokens.items.map((t) => {
              const active = isTokenActive(t);
              const isSelected = active && selectedTokenId === t.id;
              return (
                <article
                  key={t.id}
                  className={css.tokenRow}
                  data-selected={isSelected ? "true" : undefined}
                >
                  <div className={css.tokenInfo}>
                    <div className={css.tokenTitleRow}>
                      <strong>{t.name}</strong>
                      <code className={css.tokenPrefix}>{t.tokenPrefix}…</code>
                      {isSelected && (
                        <span className={css.selectedState}>

                          {isId ? "Dipakai" : "In use"}
                        </span>
                      )}
                      {!active && (
                        <span className={css.tokenState}>
                          {t.revokedAt ? (isId ? "Dicabut" : "Revoked") : (isId ? "Kedaluwarsa" : "Expired")}
                        </span>
                      )}
                    </div>
                    <p className={css.tokenMeta}>
                      <span>{t.scopes.map((scope) => scope === "read" ? (isId ? "Baca" : "Read") : scope === "write" ? (isId ? "Edit" : "Write") : (isId ? "Generasi AI" : "AI generation")).join(" · ")}</span>
                      <span>
                        {t.expiresAt
                          ? `${isId ? "s.d." : "until"} ${t.expiresAt.slice(0, 10)}`
                          : isId
                            ? "Tanpa batas"
                            : "No expiry"}
                      </span>
                      {active && !t.tokenValue && (
                        <Tooltip
                          content={isId ? "Token lama" : "Legacy token"}
                          description={isId ? "Buat token baru agar bisa dipakai pada setup." : "Create a new token to use it in setup."}
                          side="top"
                        >
                          <button type="button" className={css.infoButton} aria-label={isId ? "Info token lama" : "Legacy token info"}>
                            <Icon name="info" size={14} />
                          </button>
                        </Tooltip>
                      )}
                    </p>
                  </div>

                  <div className={css.tokenActions}>
                    {active && t.tokenValue && !isSelected && (
                      <Tooltip content={isId ? "Pakai di Setup" : "Use in Setup"} side="top">
                        <button
                          type="button"
                          className={css.iconAction}
                          aria-label={isId ? `Pakai ${t.name} di Setup` : `Use ${t.name} in Setup`}
                          onClick={() => onSelectToken(t.id)}
                        >
                          <Icon name="check" size={15} />
                        </button>
                      </Tooltip>
                    )}
                    {active && t.tokenValue && (
                      <Tooltip content={isId ? "Salin Token" : "Copy Token"} side="top">
                        <button
                          type="button"
                          className={css.iconAction}
                          aria-label={isId ? `Salin token ${t.name}` : `Copy token ${t.name}`}
                          onClick={() => void copyRawToken(t.tokenValue!)}
                        >
                          <Icon name="copy" size={15} />
                        </button>
                      </Tooltip>
                    )}
                    {!t.revokedAt && (
                      <Tooltip content={isId ? "Cabut Token" : "Revoke Token"} side="top">
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          className={`${css.iconAction} ${css.iconActionDanger}`}
                          aria-label={isId ? `Cabut token ${t.name}` : `Revoke token ${t.name}`}
                          onClick={() => setConfirmDelete(t)}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </article>
              );
            })}
            </div>
            <StudioPagination
              local
              page={pagedTokens.pagination.page}
              totalPages={pagedTokens.pagination.totalPages}
              total={pagedTokens.pagination.total}
              pageSize={pagedTokens.pagination.pageSize}
              itemCount={pagedTokens.items.length}
            />
          </>
        )}
      </div>

      {confirmDelete && (
        <ConfirmationDialog
          destructive
          label={isId ? "Cabut" : "Revoke"}
          message={
            isId
              ? "Token ini akan langsung dicabut dan AI agent yang memakainya tidak lagi memiliki akses ke proyekmu."
              : "This token will be immediately revoked and any AI agent using it will lose access to your projects."
          }
          subject={`${confirmDelete.name} (${confirmDelete.tokenPrefix}…)`}
          title={isId ? "Cabut personal token?" : "Revoke personal token?"}
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => handleDelete(confirmDelete.id)}
        />
      )}
    </section>
  );
}
