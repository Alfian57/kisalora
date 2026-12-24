import type { ReactNode } from "react";
import css from "./support-chat-widget.module.css";

const INLINE_TOKEN_PATTERN = /(\*\*[^*\n]{1,140}\*\*|`[^`\n]{1,80}`|KISALORA10|\/api\/v1\/mcp)/g;
const BULLET_LINE_PATTERN = /^[•*-]\s+/;
const ORDERED_LINE_PATTERN = /^\d+[.)]\s+/;

function renderInline(text: string): ReactNode[] {
  const parts = text.split(INLINE_TOKEN_PATTERN);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className={css.replyLead}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={idx} className={css.inlineCode}>
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part === "KISALORA10" || part === "/api/v1/mcp") {
      return (
        <code key={idx} className={css.inlineCode}>
          {part}
        </code>
      );
    }
    return part.replace(/\*\*/g, "");
  });
}

function renderListItem(rawLine: string, stripPattern: RegExp) {
  const cleaned = rawLine.replace(stripPattern, "").trim();
  const boldLeadMatch = cleaned.match(/^\*\*([^*\n]{1,72})\*\*\s*[:—-]\s+(.+)$/);
  if (boldLeadMatch) {
    return (
      <>
        <strong className={css.replyLead}>{renderInline(boldLeadMatch[1]!)}</strong>
        <span className={css.replyText}> — {renderInline(boldLeadMatch[2]!)}</span>
      </>
    );
  }
  const colonIdx = cleaned.indexOf(": ");
  if (colonIdx > 1 && colonIdx <= 68 && !cleaned.slice(0, colonIdx).includes("**")) {
    const lead = cleaned.slice(0, colonIdx);
    const rest = cleaned.slice(colonIdx + 2);
    return (
      <>
        <strong className={css.replyLead}>{renderInline(lead)}</strong>
        <span className={css.replyText}> — {renderInline(rest)}</span>
      </>
    );
  }
  return renderInline(cleaned);
}

type Segment =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "bullets"; lines: string[] }
  | { kind: "ordered"; lines: string[] };

function groupBlockLines(lines: string[]): Segment[] {
  const segments: Segment[] = [];
  for (const line of lines) {
    const kind: Segment["kind"] = BULLET_LINE_PATTERN.test(line)
      ? "bullets"
      : ORDERED_LINE_PATTERN.test(line)
        ? "ordered"
        : "paragraph";
    const prev = segments.at(-1);
    if (prev && prev.kind === kind) {
      prev.lines.push(line);
    } else {
      segments.push({ kind, lines: [line] });
    }
  }
  return segments;
}

export function SupportChatMessage({ content, role }: { content: string; role: "user" | "assistant" }) {
  if (role === "user") {
    return <div>{content}</div>;
  }

  const blocks = content
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  return (
    <div className={css.replyBody}>
      {blocks.map((block, blockIdx) => {
        const lines = block
          .split("\n")
          .map((l) => l.trim().replace(/^#{1,6}\s+/, ""))
          .filter(Boolean);

        if (
          blockIdx === 0 &&
          blocks.length >= 2 &&
          lines.length === 1 &&
          !BULLET_LINE_PATTERN.test(lines[0]!) &&
          !ORDERED_LINE_PATTERN.test(lines[0]!) &&
          lines[0]!.length <= 68 &&
          !/[.!?]$/.test(lines[0]!)
        ) {
          return (
            <p key={blockIdx} className={css.replyHeading}>
              {renderInline(lines[0]!)}
            </p>
          );
        }

        const segments = groupBlockLines(lines);
        const isSingleParagraph = segments.length === 1 && segments[0]!.kind === "paragraph";
        const isClosingHint =
          isSingleParagraph &&
          blockIdx === blocks.length - 1 &&
          blocks.length >= 2 &&
          block.length <= 95;

        return (
          <div key={blockIdx} className={css.replyGroup}>
            {segments.map((seg, segIdx) => {
              if (seg.kind === "bullets") {
                return (
                  <ul key={segIdx} className={css.replyList}>
                    {seg.lines.map((line, i) => (
                      <li key={i}>{renderListItem(line, BULLET_LINE_PATTERN)}</li>
                    ))}
                  </ul>
                );
              }
              if (seg.kind === "ordered") {
                return (
                  <ol key={segIdx} className={css.replyOrderedList}>
                    {seg.lines.map((line, i) => (
                      <li key={i}>{renderListItem(line, ORDERED_LINE_PATTERN)}</li>
                    ))}
                  </ol>
                );
              }
              return (
                <p key={segIdx} className={isClosingHint ? css.replyNote : css.replyParagraph}>
                  {renderInline(seg.lines.join(" "))}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
