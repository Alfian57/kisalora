"use client";

import { useBrowseUrl } from "@/app/browse-url";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import styles from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { McpTokenSummary } from "@/modules/mcp/tokens";
import type { McpScope } from "@/modules/mcp/types";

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

function isTokenActive(token: McpTokenSummary): boolean {
  if (token.revokedAt) return false;
  if (token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now()) return false;
  return true;
}

function getCreateErrorMessage(code: string | null, isId: boolean): string {
  switch (code) {
    case "TOKEN_LIMIT_REACHED":
      return isId
        ? "Maksimal 10 token aktif. Cabut token yang ada terlebih dahulu."
        : "Maximum 10 active tokens allowed. Revoke an existing token first.";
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
      return isId ? "Gagal membuat token MCP." : "Failed to create MCP token.";
  }
}

type ClientTab = "claude" | "codex" | "antigravity";

export function McpAccessPanel({
  initialTokens,
  locale,
  origin,
}: {
  initialTokens: McpTokenSummary[];
  locale: string;
  origin: string;
}) {
  const isId = locale === "id";
  const [tokens, setTokens] = useState<McpTokenSummary[]>(initialTokens);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<McpScope[]>(["read", "write"]);
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const { params, pushLocal } = useBrowseUrl();
  const activeTab: ClientTab = params.get("agent") === "codex" ? "codex" : params.get("agent") === "antigravity" ? "antigravity" : "claude";

  const endpoint = `${origin.replace(/\/$/, "")}/api/v1/mcp`;
  const displayToken = revealedToken ?? "ksl_YOUR_TOKEN_HERE";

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
      setTokens((prev) => [parsed.data.summary, ...prev]);
      setRevealedToken(parsed.data.token);
      setName("");
      notifySuccess(isId ? "Token MCP dibuat. Salin sekarang." : "MCP token created. Copy it now.");
    } catch {
      const msg = isId ? "Gagal membuat token MCP." : "Failed to create MCP token.";
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(id: string) {
    try {
      const response = await fetch(`/api/v1/me/mcp-tokens/${id}`, { method: "DELETE" });
      if (!response.ok) {
        notifyError(isId ? "Gagal mencabut token." : "Failed to revoke token.");
        return;
      }
      const nowIso = new Date().toISOString();
      setTokens((prev) => prev.map((t) => (t.id === id ? { ...t, revokedAt: nowIso } : t)));
      notifySuccess(isId ? "Token MCP dicabut." : "MCP token revoked.");
    } catch {
      notifyError(isId ? "Gagal mencabut token." : "Failed to revoke token.");
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      notifySuccess(isId ? `${label} disalin.` : `${label} copied.`);
    } catch {
      notifyError(isId ? "Gagal menyalin ke clipboard." : "Failed to copy to clipboard.");
    }
  }

  const snippets: Record<ClientTab, string> = {
    claude: `claude mcp add --transport http kisalora ${endpoint} --header "Authorization: Bearer ${displayToken}"`,
    codex: `[mcp_servers.kisalora]\nurl = "${endpoint}"\nbearer_token_env_var = "KISALORA_MCP_TOKEN"\n# export KISALORA_MCP_TOKEN="${displayToken}"`,
    antigravity: JSON.stringify(
      {
        mcpServers: {
          kisalora: {
            url: endpoint,
            headers: {
              Authorization: `Bearer ${displayToken}`,
            },
          },
        },
      },
      null,
      2,
    ),
  };

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div>
        <h2 style={{ margin: "0 0 6px", fontSize: "1.15rem", display: "flex", alignItems: "center", gap: 8 }}>
          <Icon name="network" size={18} />
          {isId ? "Akses MCP (AI Agent Eksternal)" : "MCP Access (External AI Agents)"}
        </h2>
        <p style={{ margin: 0, opacity: 0.8, fontSize: "0.9rem" }}>
          {isId
            ? "Hubungkan Codex, Claude Code, atau Antigravity ke proyek Kisalora Anda memakai token personal."
            : "Connect Codex, Claude Code, or Antigravity to your Kisalora universes using a personal token."}
        </p>
      </div>

      <form onSubmit={handleCreate} style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
          <label>
            <FieldCaption required>{isId ? "Nama Token" : "Token Name"}</FieldCaption>
            <input
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isId ? "Mis. Claude Code Laptop" : "e.g. Claude Code Laptop"}
            />
          </label>
          <label>
            <FieldCaption>{isId ? "Masa Berlaku" : "Expiration"}</FieldCaption>
            <select value={expiresInDays} onChange={(e) => setExpiresInDays(e.target.value)}>
              <option value="30">{isId ? "30 hari" : "30 days"}</option>
              <option value="90">{isId ? "90 hari" : "90 days"}</option>
              <option value="365">{isId ? "1 tahun" : "1 year"}</option>
              <option value="never">{isId ? "Tanpa batas" : "Never"}</option>
            </select>
          </label>
        </div>

        <fieldset style={{ border: "1px solid rgba(255,255,255,0.12)", borderRadius: 10, padding: "10px 12px" }}>
          <legend style={{ fontSize: "0.82rem", paddingInline: 6 }}>
            {isId ? "Izin (Scopes)" : "Scopes"}
          </legend>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            {(["read", "write", "generate"] as const).map((scope) => (
              <label key={scope} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={scopes.includes(scope)}
                  onChange={() => toggleScope(scope)}
                />
                <span>
                  {scope === "read"
                    ? (isId ? "Baca proyek (read)" : "Read (read)")
                    : scope === "write"
                      ? (isId ? "Edit konten (write)" : "Edit (write)")
                      : (isId ? "Generate AI (generate)" : "AI Generate (generate)")}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {error && <p className={styles.error} role="alert">{error}</p>}

        <div>
          <button type="submit" className={styles.primary} disabled={busy || scopes.length === 0}>
            <Icon name="plus" size={15} />
            {busy ? (isId ? "Membuat..." : "Creating...") : (isId ? "Buat Token MCP" : "Create MCP Token")}
          </button>
        </div>
      </form>

      {revealedToken && (
        <div
          role="status"
          style={{
            border: "1px solid var(--studio-accent, #c7a968)",
            borderRadius: 10,
            padding: 12,
            background: "rgba(199, 169, 104, 0.08)",
            display: "grid",
            gap: 8,
          }}
        >
          <strong style={{ fontSize: "0.88rem" }}>
            {isId
              ? "Salin token ini sekarang — hanya ditampilkan sekali!"
              : "Copy this token now — it will only be shown once!"}
          </strong>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <code style={{ wordBreak: "break-all", fontSize: "0.82rem", flex: 1 }}>{revealedToken}</code>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => void copyText(revealedToken, "Token")}
            >
              <Icon name="copy" size={14} />
              {isId ? "Salin" : "Copy"}
            </button>
          </div>
        </div>
      )}

      <div style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} role="tablist">
          {(["claude", "codex", "antigravity"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              className={activeTab === tab ? styles.primary : styles.secondary}
              onClick={() => pushLocal({ agent: tab })}
            >
              {tab === "claude" ? "Claude Code" : tab === "codex" ? "Codex CLI" : "Antigravity"}
            </button>
          ))}
        </div>
        <pre
          style={{
            margin: 0,
            padding: 12,
            borderRadius: 10,
            background: "rgba(0,0,0,0.28)",
            overflowX: "auto",
            fontSize: "0.78rem",
            lineHeight: 1.5,
          }}
        >
          <code>{snippets[activeTab]}</code>
        </pre>
        <div>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => void copyText(snippets[activeTab], isId ? "Konfigurasi" : "Config")}
          >
            <Icon name="copy" size={14} />
            {isId ? "Salin Konfigurasi" : "Copy Config"}
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: "0.95rem" }}>
          {isId ? "Daftar Token" : "Your Tokens"} ({tokens.filter(isTokenActive).length})
        </h3>
        {tokens.length === 0 ? (
          <p style={{ margin: 0, opacity: 0.75, fontSize: "0.86rem" }}>
            {isId ? "Belum ada token MCP." : "No MCP tokens yet."}
          </p>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {tokens.map((t) => {
              const active = isTokenActive(t);
              return (
                <div
                  key={t.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap",
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(255,255,255,0.1)",
                  }}
                >
                  <div style={{ display: "grid", gap: 2 }}>
                    <strong>
                      {t.name} <code style={{ opacity: 0.75, fontWeight: 400 }}>{t.tokenPrefix}…</code>
                    </strong>
                    <small style={{ opacity: 0.75 }}>
                      {t.scopes.join(", ")} · {t.revokedAt
                        ? (isId ? "Dicabut" : "Revoked")
                        : !active
                          ? (isId ? "Kedaluwarsa" : "Expired")
                          : t.expiresAt
                            ? `${isId ? "s.d." : "expires"} ${t.expiresAt.slice(0, 10)}`
                            : (isId ? "Aktif" : "Active")}
                    </small>
                  </div>
                  {active && (
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => void handleRevoke(t.id)}
                    >
                      {isId ? "Cabut" : "Revoke"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
