"use client";

import { useState, type KeyboardEvent } from "react";
import { Icon } from "@/app/studio-icon";
import css from "./mcp-setup.module.css";

type ClientTab = "claude" | "codex" | "antigravity";

const TABS: readonly { id: ClientTab; label: string; hintEn: string; hintId: string }[] = [
  {
    id: "claude",
    label: "Claude Code",
    hintEn: "Run once in your terminal to register Kisalora as an HTTP MCP server.",
    hintId: "Jalankan sekali di terminal untuk mendaftarkan Kisalora sebagai server MCP HTTP.",
  },
  {
    id: "codex",
    label: "Codex CLI",
    hintEn: "Add to ~/.codex/config.toml and export your personal token.",
    hintId: "Tambahkan ke ~/.codex/config.toml lalu ekspor token personalmu.",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    hintEn: "Add this server entry to your Antigravity MCP configuration.",
    hintId: "Tambahkan entri server ini ke konfigurasi MCP Antigravity.",
  },
];

export function McpSetupSection({
  locale,
  origin,
  settingsHref,
  signUpHref,
}: {
  locale: string;
  origin: string;
  settingsHref: string;
  signUpHref: string;
}) {
  const isId = locale === "id";
  const [activeTab, setActiveTab] = useState<ClientTab>("claude");
  const [copied, setCopied] = useState(false);

  const endpoint = `${origin.replace(/\/$/, "")}/api/v1/mcp`;
  const placeholderToken = "ksl_YOUR_PERSONAL_TOKEN";

  const snippets: Record<ClientTab, string> = {
    claude: `claude mcp add --transport http kisalora ${endpoint} \\\n  --header "Authorization: Bearer ${placeholderToken}"`,
    codex: `[mcp_servers.kisalora]\nurl = "${endpoint}"\nbearer_token_env_var = "KISALORA_MCP_TOKEN"\n\n# export KISALORA_MCP_TOKEN="${placeholderToken}"`,
    antigravity: JSON.stringify(
      {
        mcpServers: {
          kisalora: {
            url: endpoint,
            headers: {
              Authorization: `Bearer ${placeholderToken}`,
            },
          },
        },
      },
      null,
      2,
    ),
  };

  const activeMeta = TABS.find((t) => t.id === activeTab) ?? TABS[0];

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const nextIndex = event.key === "ArrowRight" ? (index + 1) % TABS.length : (index - 1 + TABS.length) % TABS.length;
    setActiveTab(TABS[nextIndex]!.id);
    setCopied(false);
  }

  async function copySnippet() {
    try {
      await navigator.clipboard.writeText(snippets[activeTab]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  }

  const steps = isId
    ? [
        {
          title: "Buat token MCP personal",
          body: "Buka Studio → Pengaturan Akun → Akses MCP, lalu pilih izin read, write, atau generate sesuai kebutuhan.",
        },
        {
          title: "Salin konfigurasi ke AI agent",
          body: "Tempel konfigurasi untuk Claude Code, Codex CLI, atau Antigravity yang mengarah ke endpoint /api/v1/mcp.",
        },
        {
          title: "Edit dunia & cerita otomatis",
          body: "Minta agent membaca proyek, menambah karakter, menyusun scene & shot, memperbaiki dialog, hingga menjadwalkan generate AI.",
        },
      ]
    : [
        {
          title: "Create a personal MCP token",
          body: "Open Studio → Account Settings → MCP Access and choose scoped read, write, or generate permissions.",
        },
        {
          title: "Paste the config into your agent",
          body: "Drop the ready-made snippet into Claude Code, Codex CLI, or Antigravity pointing to /api/v1/mcp.",
        },
        {
          title: "Direct your universe hands-free",
          body: "Ask your agent to inspect projects, refine characters, draft scenes and shots, edit dialogue, or queue AI generations.",
        },
      ];

  const badges = isId
    ? ["27 tool domain", "2 resource proyek", "Scope read / write / generate", "Cabut token kapan saja"]
    : ["27 domain tools", "2 live resources", "Scoped read / write / generate", "Revoke anytime"];

  return (
    <section aria-labelledby="mcp-title" className={css.mcpSection} id="mcp">
      <div className={css.container}>
        <div className={css.layout}>
          <div className={css.copyColumn}>
            <p className={css.eyebrow}>
              {isId ? "Integrasi MCP · AI Agent Eksternal" : "MCP Server · Bring Your Own Agent"}
            </p>
            <h2 className={css.title} id="mcp-title">
              {isId ? "Atur proyek Kisalora langsung dari AI agent-mu" : "Edit your Kisalora worlds from your own AI agent"}
            </h2>
            <p className={css.subtitle}>
              {isId
                ? "Hubungkan Claude Code, Codex CLI, atau Antigravity melalui Streamable HTTP MCP. Semua mutasi tetap tunduk pada batas paket, kredit, dan kepemilikan akunmu."
                : "Connect Claude Code, Codex CLI, or Antigravity over Streamable HTTP MCP. Every call respects your workspace ownership, plan limits, and credit balance on the server."}
            </p>

            <ol className={css.steps}>
              {steps.map((step, index) => (
                <li className={css.stepItem} key={step.title}>
                  <span className={css.stepNumber} aria-hidden="true">{index + 1}</span>
                  <div className={css.stepBody}>
                    <strong>{step.title}</strong>
                    <p>{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className={css.badges}>
              {badges.map((item) => (
                <span className={css.badge} key={item}>{item}</span>
              ))}
            </div>

            <div className={css.actions}>
              <a className={css.primaryBtn} href={settingsHref}>
                <Icon name="network" size={16} />
                <span>{isId ? "Buat Token MCP di Studio" : "Create MCP Token in Studio"}</span>
              </a>
              <a className={css.secondaryBtn} href={signUpHref}>
                <span>{isId ? "Daftar Gratis" : "Start Free"}</span>
              </a>
            </div>
          </div>

          <div className={css.codeCard}>
            <div className={css.codeHeader}>
              <div className={css.tabs} role="tablist" aria-label={isId ? "Pilih klien MCP" : "Choose MCP client"}>
                {TABS.map((tab, index) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`mcp-tab-${tab.id}`}
                    aria-selected={activeTab === tab.id}
                    aria-controls={`mcp-panel-${tab.id}`}
                    tabIndex={activeTab === tab.id ? 0 : -1}
                    className={css.tab}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setCopied(false);
                    }}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={css.copyBtn}
                onClick={() => void copySnippet()}
                aria-live="polite"
              >
                <Icon name={copied ? "check" : "copy"} size={14} />
                <span>{copied ? (isId ? "Disalin" : "Copied") : (isId ? "Salin" : "Copy")}</span>
              </button>
            </div>

            <div className={css.endpointRow}>
              <span>{isId ? "Endpoint Streamable HTTP" : "Streamable HTTP Endpoint"}</span>
              <code>{endpoint}</code>
            </div>

            <div
              role="tabpanel"
              id={`mcp-panel-${activeTab}`}
              aria-labelledby={`mcp-tab-${activeTab}`}
            >
              <pre className={css.pre}>
                <code>{snippets[activeTab]}</code>
              </pre>
            </div>

            <div className={css.codeFooter}>
              <span className={css.codeFooterLabel}>
                {isId ? "Petunjuk singkat" : "Quick setup note"}
              </span>
              <p>{isId ? activeMeta.hintId : activeMeta.hintEn}</p>
              <span className={css.codeFooterLabel} style={{ marginTop: 6 }}>
                {isId ? "Contoh perintah ke agent" : "Example agent prompt"}
              </span>
              <p>
                {isId
                  ? "“Daftar semua karakter di The Verdant Archive, tambahkan Scene 4 di episode pertama, lalu buat 3 shot pembuka beserta dialognya.”"
                  : "“List all characters in The Verdant Archive, add Scene 4 to Episode 1, and draft 3 opening shots with synced dialogue.”"}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
