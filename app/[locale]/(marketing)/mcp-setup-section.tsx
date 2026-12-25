import { Icon } from "@/app/studio-icon";
import css from "./mcp-setup.module.css";

const SUPPORTED_AGENTS = [
  {
    id: "claude",
    name: "Claude Code",
    maker: "Anthropic",
    logo: "/marketing/agents/claude.svg",
    noteEn: "Terminal & IDE coding agent with native HTTP MCP support",
    noteId: "Agent terminal & IDE dengan dukungan MCP HTTP bawaan",
  },
  {
    id: "codex",
    name: "Codex CLI",
    maker: "OpenAI",
    logo: "/marketing/agents/codex.svg",
    noteEn: "Command-line agent connected via scoped bearer token",
    noteId: "Agent command-line terhubung lewat personal token ber-scope",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    maker: "Google",
    logo: "/marketing/agents/antigravity.svg",
    noteEn: "Agentic workspace integrated directly with your universes",
    noteId: "Ruang kerja agentic yang terhubung langsung ke proyekmu",
  },
] as const;

export function McpSetupSection({ locale }: { locale: string }) {
  const isId = locale === "id";

  const capabilities = isId
    ? [
        {
          icon: "book" as const,
          title: "Kelola dunia & karakter",
          body: "AI agent dapat membaca dan memperbarui karakter, lokasi, relasi, serta lore proyekmu.",
        },
        {
          icon: "storyboard" as const,
          title: "Susun adegan & dialog",
          body: "Rancang scene, shot storyboard, hingga naskah dialog lebih cepat dari agent favoritmu.",
        },
        {
          icon: "lock" as const,
          title: "Aman dengan personal token",
          body: "Atur izin read, write, atau generate di Studio. Semua aksi patuh pada batas paket & kreditmu.",
        },
      ]
    : [
        {
          icon: "book" as const,
          title: "Direct worlds & characters",
          body: "Let your AI agent inspect and refine characters, locations, relationships, and world lore.",
        },
        {
          icon: "storyboard" as const,
          title: "Draft scenes & dialogue",
          body: "Outline episodes, break down storyboard shots, and polish dialogue from your own agent.",
        },
        {
          icon: "lock" as const,
          title: "Scoped personal token control",
          body: "Grant read, write, or generate access in Studio. Every call respects plan limits and credits.",
        },
      ];

  const stats = isId
    ? [
        { value: "27", label: "Tool domain" },
        { value: "2", label: "Resource live" },
        { value: "3", label: "Level scope" },
      ]
    : [
        { value: "27", label: "Domain tools" },
        { value: "2", label: "Live resources" },
        { value: "3", label: "Scope levels" },
      ];

  return (
    <section aria-labelledby="mcp-title" className={css.mcpSection} id="mcp">
      <div className={css.container}>
        <div className={css.layout}>
          <div className={css.copyColumn}>
            <p className={css.eyebrow}>
              {isId ? "Integrasi MCP · AI Agent Eksternal" : "MCP Support · External AI Agents"}
            </p>
            <h2 className={css.title} id="mcp-title">
              {isId
                ? "Kisalora mendukung MCP untuk AI agent favoritmu"
                : "Kisalora natively supports MCP for your favorite AI agents"}
            </h2>
            <p className={css.subtitle}>
              {isId
                ? "Hubungkan Claude Code, Codex CLI, Antigravity, maupun klien MCP standar langsung ke ruang kerja Kisalora. Kelola setup lengkap dan personal token dengan mudah dari dalam Studio."
                : "Connect Claude Code, Codex CLI, Antigravity, or any standard MCP client directly to your Kisalora workspace. Manage full setup and personal tokens seamlessly inside Studio."}
            </p>

            <ul className={css.capabilities}>
              {capabilities.map((item) => (
                <li className={css.capabilityItem} key={item.title}>
                  <div className={css.capabilityHeader}>
                    <span className={css.capabilityIcon} aria-hidden="true">
                      <Icon name={item.icon} size={17} />
                    </span>
                    <strong>{item.title}</strong>
                  </div>
                  <p className={css.capabilityDescription}>{item.body}</p>
                </li>
              ))}
            </ul>
          </div>

          <div className={css.showcaseCard}>
            <header className={css.showcaseHeader}>
              <div className={css.protocolBadge}>
                <Icon name="network" size={16} className={css.protocolIcon} />
                <span>Model Context Protocol</span>
              </div>
            </header>

            <div className={css.agentList}>
              {SUPPORTED_AGENTS.map((agent) => (
                <article className={css.agentRow} key={agent.id}>
                  <div className={css.agentLogoBox}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={agent.logo}
                      alt={`${agent.name} logo`}
                      width={26}
                      height={26}
                      className={css.agentLogo}
                    />
                  </div>
                  <div className={css.agentInfo}>
                    <div className={css.agentNameRow}>
                      <strong>{agent.name}</strong>
                      <span className={css.agentMaker}>{agent.maker}</span>
                    </div>
                    <p>{isId ? agent.noteId : agent.noteEn}</p>
                  </div>
                </article>
              ))}
            </div>

            <dl className={css.statStrip}>
              {stats.map((stat) => (
                <div key={stat.label} className={css.statItem}>
                  <dt>{stat.label}</dt>
                  <dd>{stat.value}</dd>
                </div>
              ))}
            </dl>

            <figure className={css.promptCard}>
              <figcaption className={css.promptCaption}>
                <Icon name="chat" size={13} className={css.promptCaptionIcon} />
                <span>
                  {isId ? "Contoh perintah ke AI agent" : "Example prompt for your AI agent"}
                </span>
              </figcaption>
              <blockquote className={css.promptQuote}>
                {isId
                  ? "Periksa karakter di The Verdant Archive, tambahkan Scene 4 di episode pertama, lalu susun 3 shot pembuka beserta dialognya."
                  : "Inspect characters in The Verdant Archive, add Scene 4 to Episode 1, and draft 3 opening shots with dialogue."}
              </blockquote>
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}
