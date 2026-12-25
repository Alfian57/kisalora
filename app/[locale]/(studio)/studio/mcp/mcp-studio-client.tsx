"use client";

import { useState, type KeyboardEvent } from "react";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { McpSetupTokenItem } from "@/modules/mcp/tokens";
import { McpTokenManager, isTokenActive } from "./mcp-token-manager";
import css from "./mcp-studio.module.css";

type ClientTab = "claude" | "codex" | "antigravity";

const AGENT_TABS: readonly {
  id: ClientTab;
  name: string;
  maker: string;
  logo: string;
  codeTitleEn: string;
  codeTitleId: string;
  hintEn: string;
  hintId: string;
  copyLabelEn: string;
  copyLabelId: string;
}[] = [
  {
    id: "claude",
    name: "Claude Code",
    maker: "Anthropic",
    logo: "/marketing/agents/claude.svg",
    codeTitleEn: "Terminal · Claude Code",
    codeTitleId: "Terminal · Claude Code",
    hintEn: "Run once in your terminal to register Kisalora as an HTTP MCP server in Claude Code.",
    hintId: "Jalankan sekali di terminal untuk mendaftarkan Kisalora sebagai server MCP HTTP di Claude Code.",
    copyLabelEn: "Copy Command",
    copyLabelId: "Salin Command",
  },
  {
    id: "codex",
    name: "Codex CLI",
    maker: "OpenAI",
    logo: "/marketing/agents/codex.svg",
    codeTitleEn: "~/.codex/config.toml · Codex CLI",
    codeTitleId: "~/.codex/config.toml · Codex CLI",
    hintEn: "Add this block to ~/.codex/config.toml and export your KISALORA_MCP_TOKEN environment variable.",
    hintId: "Tambahkan blok ini ke ~/.codex/config.toml lalu jalankan perintah export KISALORA_MCP_TOKEN di shell kamu.",
    copyLabelEn: "Copy Config",
    copyLabelId: "Salin Konfigurasi",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    maker: "Google",
    logo: "/marketing/agents/antigravity.svg",
    codeTitleEn: "MCP JSON · Antigravity",
    codeTitleId: "MCP JSON · Antigravity",
    hintEn: "Paste this JSON entry into your Antigravity MCP servers configuration.",
    hintId: "Tempel konfigurasi JSON ini ke pengaturan server MCP Antigravity kamu.",
    copyLabelEn: "Copy JSON",
    copyLabelId: "Salin JSON",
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
  const [activeTab, setActiveTab] = useState<ClientTab>("claude");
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
    setActiveTab(AGENT_TABS[next]!.id);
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
      <header className={css.pageHeader}>
        <div className={css.headerText}>
          <p className={css.eyebrow}>
            {isId ? "Model Context Protocol · Ruang Kerja" : "Model Context Protocol · Workspace"}
          </p>
          <h1 className={css.title}>
            {isId ? "Setup MCP & Personal Token" : "MCP Setup & Personal Tokens"}
          </h1>
          <p className={css.intro}>
            {isId
              ? "Hubungkan AI agent eksternal ke proyek Kisalora milikmu. Saat menyalin command di bawah, placeholder PERSONAL_TOKEN otomatis diganti dengan personal token aktif milikmu."
              : "Connect external AI agents to your Kisalora projects. When copying a command below, PERSONAL_TOKEN is automatically replaced with your active personal token."}
          </p>
        </div>
      </header>

      <section className={css.card} aria-labelledby="mcp-quick-setup-heading">
        <header className={css.cardHeader}>
          <div>
            <h2 id="mcp-quick-setup-heading" className={css.cardTitle}>
              <Icon name="network" size={18} />
              <span>{isId ? "Setup Cepat AI Agent" : "Quick AI Agent Setup"}</span>
            </h2>
            <p className={css.cardDescription}>
              {isId
                ? "Pilih AI agent yang kamu gunakan lalu salin command siap pakai."
                : "Choose your AI agent and copy the ready-to-run command."}
            </p>
          </div>
          <div className={css.endpointChip}>
            <span>HTTP MCP</span>
            <code>{endpoint}</code>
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
              aria-controls={`studio-mcp-panel-${agent.id}`}
              tabIndex={activeTab === agent.id ? 0 : -1}
              className={css.agentTab}
              onClick={() => setActiveTab(agent.id)}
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
                <small>{agent.maker}</small>
              </span>
            </button>
          ))}
        </div>

        {selectedToken ? (
          <div className={css.tokenActiveBar}>
            <div className={css.tokenActiveMeta}>
              <Icon name="check" size={15} className={css.readyIcon} />
              <span className={css.readyText}>
                {isId ? "Personal token aktif otomatis disisipkan:" : "Active personal token auto-filled:"}
              </span>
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
            <button
              type="button"
              className={css.ghostBtn}
              onClick={() => setShowTokenInPreview((v) => !v)}
            >
              <Icon name={showTokenInPreview ? "eyeOff" : "eye"} size={14} />
              <span>
                {showTokenInPreview
                  ? isId
                    ? "Samarkan"
                    : "Mask"
                  : isId
                    ? "Tampilkan"
                    : "Reveal"}
              </span>
            </button>
          </div>
        ) : (
          <div className={css.tokenAlert} role="note">
            <div className={css.tokenAlertHeader}>
              <Icon name="warning" size={16} className={css.tokenAlertIcon} />
              <strong>
                {isId
                  ? "Belum ada personal token aktif untuk auto-fill"
                  : "No active personal token for auto-fill yet"}
              </strong>
            </div>
            <p className={css.tokenAlertText}>
              {isId
                ? "Buat personal token pada bagian Kelola Personal Token di bawah agar placeholder PERSONAL_TOKEN otomatis terganti saat kamu menyalin command."
                : "Create a personal token in the Manage Personal Tokens section below so PERSONAL_TOKEN is automatically replaced when you copy commands."}
            </p>
          </div>
        )}

        <div
          role="tabpanel"
          id={`studio-mcp-panel-${activeTab}`}
          aria-labelledby={`studio-mcp-tab-${activeTab}`}
          className={css.codePanel}
        >
          <div className={css.codePanelHeader}>
            <span className={css.codePanelTitle}>
              {isId ? activeAgent.codeTitleId : activeAgent.codeTitleEn}
            </span>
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
                      ? `Command ${activeAgent.name} disalin dengan personal token aslimu.`
                      : `${activeAgent.name} command copied with your real personal token.`
                    : isId
                      ? `Command ${activeAgent.name} disalin (buat personal token di bawah agar PERSONAL_TOKEN terisi otomatis).`
                      : `${activeAgent.name} command copied (create a personal token below to auto-fill PERSONAL_TOKEN).`,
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
          <pre className={css.codePre}>
            <code>{previewSnippetText}</code>
          </pre>
          <div className={css.codePanelFooter}>
            <p className={css.codeHint}>{isId ? activeAgent.hintId : activeAgent.hintEn}</p>
          </div>
        </div>
      </section>

      <McpTokenManager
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
