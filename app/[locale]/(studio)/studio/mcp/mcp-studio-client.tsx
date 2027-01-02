"use client";

import { useState, type KeyboardEvent } from "react";
import { useBrowseUrl } from "@/app/browse-url";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import workspace from "@/app/workspace.module.css";
import dialogStyles from "@/app/dialog.module.css";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { McpSetupTokenItem } from "@/modules/mcp/tokens";
import { McpTokenManager, isTokenActive } from "./mcp-token-manager";
import css from "./mcp-studio.module.css";
import { StudioHubHeader } from "../hub/studio-hub-ui";

type ClientTab = "claude" | "codex" | "antigravity";

const AGENT_TABS: readonly {
  id: ClientTab;
  name: string;
  logo: string;
  codeTitle: string;
  hintEn: string;
  hintId: string;
  copyLabelEn: string;
  copyLabelId: string;
}[] = [
  {
    id: "claude",
    name: "Claude Code",
    logo: "/marketing/agents/claude.svg",
    codeTitle: "Terminal · Claude Code",
    hintEn: "Run once in your terminal to register Kisalora as an HTTP MCP server in Claude Code.",
    hintId: "Jalankan sekali di terminal untuk mendaftarkan Kisalora sebagai server MCP HTTP di Claude Code.",
    copyLabelEn: "Copy",
    copyLabelId: "Salin",
  },
  {
    id: "codex",
    name: "Codex CLI",
    logo: "/marketing/agents/codex.svg",
    codeTitle: "~/.codex/config.toml · Codex CLI",
    hintEn: "Save the TOML section in ~/.codex/config.toml and run the export line in your shell.",
    hintId: "Simpan bagian TOML di ~/.codex/config.toml dan jalankan baris export di terminal.",
    copyLabelEn: "Copy",
    copyLabelId: "Salin",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    logo: "/marketing/agents/antigravity.svg",
    codeTitle: "MCP JSON · Antigravity",
    hintEn: "Paste this JSON entry into your Antigravity MCP servers configuration.",
    hintId: "Tempel konfigurasi JSON ini ke pengaturan server MCP Antigravity kamu.",
    copyLabelEn: "Copy",
    copyLabelId: "Salin",
  },
];

function buildSnippet(tab: ClientTab, endpoint: string, token: string): string {
  if (tab === "claude") {
    return `claude mcp add --transport http kisalora ${endpoint} \\\n  --header "Authorization: Bearer ${token}"`;
  }
  if (tab === "codex") {
    return `[mcp_servers.kisalora]\nurl = "${endpoint}"\nbearer_token_env_var = "KISALORA_MCP_TOKEN"\n\nexport KISALORA_MCP_TOKEN="${token}"`;
  }
  return JSON.stringify(
    {
      mcpServers: {
        kisalora: {
          url: endpoint,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2,
  );
}

function maskToken(token: string): string {
  return `${token.slice(0, 10)}••••••••••••••••••••`;
}

export function McpStudioClient({
  initialTokens,
  locale,
  origin,
}: {
  initialTokens: McpSetupTokenItem[];
  locale: string;
  origin: string;
}) {
  const isId = locale === "id";
  const [tokens, setTokens] = useState<McpSetupTokenItem[]>(initialTokens);
  const { params, push } = useBrowseUrl();
  const activeTab: ClientTab = AGENT_TABS.find((agent) => agent.id === params.get("agent"))?.id ?? "claude";
  const [createOpen, setCreateOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [showTokenInPreview, setShowTokenInPreview] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const usableTokens = tokens.filter((t) => isTokenActive(t) && Boolean(t.tokenValue));
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(
    () => usableTokens[0]?.id ?? null,
  );

  const selectedToken =
    usableTokens.find((t) => t.id === selectedTokenId) ?? usableTokens[0] ?? null;

  const endpoint = `${origin.replace(/\/$/, "")}/api/v1/mcp`;
  const activeAgent = AGENT_TABS.find((t) => t.id === activeTab) ?? AGENT_TABS[0]!;

  const realTokenValue = selectedToken?.tokenValue ?? "PERSONAL_TOKEN";
  const previewTokenValue = selectedToken?.tokenValue
    ? showTokenInPreview
      ? selectedToken.tokenValue
      : maskToken(selectedToken.tokenValue)
    : "PERSONAL_TOKEN";

  const copySnippetText = buildSnippet(activeTab, endpoint, realTokenValue);
  const previewSnippetText = buildSnippet(activeTab, endpoint, previewTokenValue);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % AGENT_TABS.length
        : (index - 1 + AGENT_TABS.length) % AGENT_TABS.length;
    const nextAgent = AGENT_TABS[next]!;
    push({ agent: nextAgent.id });
    document.getElementById(`studio-mcp-tab-${nextAgent.id}`)?.focus();
  }

  async function handleCopy(text: string, key: string, message: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      notifySuccess(message);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2200);
    } catch {
      notifyError(isId ? "Gagal menyalin ke clipboard." : "Failed to copy to clipboard.");
    }
  }

  return (
    <div className={css.page}>
      <StudioHubHeader
        title={isId ? "Setup MCP" : "MCP Setup"}
        description={
          isId
            ? "Hubungkan AI agent ke ruang kerja Kisalora. LLM agent Anda dipakai langsung untuk merencanakan adegan & prompt (0 kredit); kredit Kisalora khusus untuk generate media."
            : "Connect your AI agent to Kisalora. Your own agent's LLM handles scene planning & prompt craft at 0 credits, saving Kisalora credits strictly for media generation."
        }
        actions={<button type="button" className={workspace.primary} aria-haspopup="dialog" onClick={() => setCreateOpen(true)}>
          <Icon name="plus" size={15} />{isId ? "Buat token" : "Create token"}
        </button>}
      />

      <section className={css.card} aria-labelledby="mcp-quick-setup-heading">
        <header className={css.cardHeader}>
          <div>
            <h2 id="mcp-quick-setup-heading" className={css.cardTitle}>
              {isId ? "Konfigurasi agent" : "Agent configuration"}
            </h2>
          </div>
          <div className={css.endpointChip}>
            <span className={css.endpointLabel}>{isId ? "Endpoint MCP" : "MCP endpoint"}</span>
            <code>{endpoint}</code>
            <Tooltip content={isId ? "Salin endpoint" : "Copy endpoint"} side="top">
              <button
                type="button"
                className={css.inlineIconBtn}
                aria-label={isId ? "Salin endpoint MCP" : "Copy MCP endpoint"}
                onClick={() =>
                  void handleCopy(
                    endpoint,
                    "endpoint",
                    isId ? "Endpoint MCP disalin." : "MCP endpoint copied.",
                  )
                }
              >
                <Icon name={copiedKey === "endpoint" ? "check" : "copy"} size={14} />
              </button>
            </Tooltip>
          </div>
        </header>

        <div
          className={css.agentTabs}
          role="tablist"
          aria-label={isId ? "Pilih AI agent" : "Choose AI agent"}
        >
          {AGENT_TABS.map((agent, index) => (
            <button
              key={agent.id}
              type="button"
              role="tab"
              id={`studio-mcp-tab-${agent.id}`}
              aria-selected={activeTab === agent.id}
              aria-controls="studio-mcp-panel"
              tabIndex={activeTab === agent.id ? 0 : -1}
              className={css.agentTab}
              onClick={() => push({ agent: agent.id })}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={agent.logo}
                alt=""
                aria-hidden="true"
                width={20}
                height={20}
                className={css.agentTabLogo}
              />
              <span className={css.agentTabText}>
                <strong>{agent.name}</strong>
              </span>
            </button>
          ))}
        </div>

        {selectedToken ? (
          <div className={css.tokenActiveBar}>
            <div className={css.tokenActiveMeta}>
              <Icon name="check" size={15} className={css.readyIcon} />
              <span className={css.readyText}>{isId ? "Token aktif" : "Active token"}</span>
              {usableTokens.length > 1 ? (
                <select
                  aria-label={isId ? "Pilih personal token untuk setup" : "Select personal token for setup"}
                  className={css.tokenSelect}
                  value={selectedToken.id}
                  onChange={(e) => setSelectedTokenId(e.target.value)}
                >
                  {usableTokens.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.tokenPrefix}…)
                    </option>
                  ))}
                </select>
              ) : (
                <span className={css.activeTokenLabel}>
                  {selectedToken.name} (<code>{selectedToken.tokenPrefix}…</code>)
                </span>
              )}
            </div>
            <Tooltip content={showTokenInPreview ? (isId ? "Samarkan token" : "Mask token") : (isId ? "Tampilkan token" : "Reveal token")} side="top">
              <button
                type="button"
                className={css.tokenRevealBtn}
                aria-label={showTokenInPreview ? (isId ? "Samarkan token" : "Mask token") : (isId ? "Tampilkan token" : "Reveal token")}
                onClick={() => setShowTokenInPreview((value) => !value)}
              >
                <Icon name={showTokenInPreview ? "eyeOff" : "eye"} size={15} />
              </button>
            </Tooltip>
          </div>
        ) : (
          <div className={css.tokenAlert} role="note">
            <div className={css.tokenAlertHeader}>
              <Icon name="warning" size={16} className={css.tokenAlertIcon} />
              <strong>{isId ? "Belum ada token siap pakai" : "No usable token yet"}</strong>
            </div>
            <span className={css.tokenHint}>{isId ? "Konfigurasi memakai placeholder token." : "Configuration uses a token placeholder."}</span>
          </div>
        )}

        <div
          role="tabpanel"
          id="studio-mcp-panel"
          aria-labelledby={`studio-mcp-tab-${activeTab}`}
          className={css.codePanel}
        >
          <div className={css.codePanelHeader}>
            <span className={css.codePanelTitle}>
              {activeAgent.codeTitle}
            </span>
            <div className={css.codeActions}>
              <Tooltip content={isId ? "Petunjuk konfigurasi" : "Configuration instructions"} side="top">
                <button type="button" className={css.infoButton} aria-haspopup="dialog" aria-label={isId ? "Petunjuk konfigurasi" : "Configuration instructions"} onClick={() => setHelpOpen(true)}>
                  <Icon name="info" size={16} />
                </button>
              </Tooltip>
              <button
                type="button"
                className={css.copySnippetBtn}
                data-copied={copiedKey === `snippet-${activeTab}` ? "true" : undefined}
                onClick={() =>
                  void handleCopy(
                    copySnippetText,
                    `snippet-${activeTab}`,
                    selectedToken?.tokenValue
                      ? isId
                        ? `${activeAgent.name}: command disalin.`
                        : `${activeAgent.name} command copied.`
                      : isId
                        ? `${activeAgent.name}: command disalin dengan placeholder token.`
                        : `${activeAgent.name} command copied with a token placeholder.`,
                  )
                }
              >
                <Icon name={copiedKey === `snippet-${activeTab}` ? "check" : "copy"} size={14} />
                <span>
                  {copiedKey === `snippet-${activeTab}`
                    ? isId
                      ? "Tersalin"
                      : "Copied"
                    : isId
                      ? activeAgent.copyLabelId
                      : activeAgent.copyLabelEn}
                </span>
              </button>
            </div>
          </div>
          <pre className={css.codePre}>
            <code>{previewSnippetText}</code>
          </pre>
        </div>
      </section>

      <StudioActionDialog open={helpOpen} onClose={() => setHelpOpen(false)} title={isId ? "Petunjuk konfigurasi" : "Configuration instructions"} description={activeAgent.name}>
        <div className={workspace.section}>
          <p className={workspace.cardText}>{isId ? activeAgent.hintId : activeAgent.hintEn}</p>
          <p className={workspace.cardText}>
            {isId
              ? "Mode Bring Your Own Brain (BYOB): gunakan MCP prompts bawaan (`kisalora_director_workflow`, `kisalora_scene_planner`, `kisalora_prompt_craft`) serta tool `get_grounded_creative_context` + `commit_authored_scene` (0 kredit) agar LLM milik Anda yang berpikir tanpa memanggil LLM server Kisalora."
              : "Bring Your Own Brain (BYOB) mode: use built-in MCP prompts (`kisalora_director_workflow`, `kisalora_scene_planner`, `kisalora_prompt_craft`) plus `get_grounded_creative_context` + `commit_authored_scene` (0 credits) so your own LLM handles creative thinking with zero server LLM calls."}
          </p>
          <p className={workspace.cardText}>{isId ? "Token terpilih akan dipakai saat menyalin konfigurasi. Tanpa token siap pakai, ganti PERSONAL_TOKEN secara manual." : "The selected token is used when copying. Without a usable token, replace PERSONAL_TOKEN manually."}</p>
        </div>
        <div className={dialogStyles.actions}>
          <button type="button" className={workspace.secondary} onClick={() => setHelpOpen(false)}>{isId ? "Tutup" : "Close"}</button>
        </div>
      </StudioActionDialog>

      <McpTokenManager
        createOpen={createOpen}
        onCreateOpenChange={setCreateOpen}
        locale={locale}
        selectedTokenId={selectedToken?.id ?? null}
        tokens={tokens}
        onCreated={(item) => {
          setTokens((prev) => [item, ...prev]);
          setSelectedTokenId(item.id);
        }}
        onDeleted={(id) => {
          const revokedAt = new Date().toISOString();
          const updated = tokens.map((t) =>
            t.id === id ? { ...t, revokedAt, tokenValue: null } : t,
          );
          setTokens(updated);
          if (selectedTokenId === id) {
            const nextUsable = updated.find((t) => isTokenActive(t) && t.tokenValue);
            setSelectedTokenId(nextUsable?.id ?? null);
          }
        }}
        onSelectToken={(id) => setSelectedTokenId(id)}
      />
    </div>
  );
}
