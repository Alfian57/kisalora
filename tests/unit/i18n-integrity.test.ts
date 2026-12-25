import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

function flattenKeys(value: unknown, prefix = ""): Array<{ key: string; value: unknown }> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [{ key: prefix, value }];
  }
  const out: Array<{ key: string; value: unknown }> = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const next = prefix ? `${prefix}.${k}` : k;
    out.push(...flattenKeys(v, next));
  }
  return out;
}

function findMessagePairs(): Array<{ name: string; enPath: string; idPath: string }> {
  const dir = "messages";
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const pairs: Array<{ name: string; enPath: string; idPath: string }> = [];

  for (const file of files) {
    if (file === "en.json") {
      pairs.push({ name: "core", enPath: join(dir, "en.json"), idPath: join(dir, "id.json") });
    } else if (file.endsWith("-en.json")) {
      const name = file.slice(0, -"-en.json".length);
      pairs.push({ name, enPath: join(dir, file), idPath: join(dir, `${name}-id.json`) });
    }
  }
  return pairs;
}

describe("i18n message bundle integrity", () => {
  const pairs = findMessagePairs();

  it("discovers en/id pairs including core en.json/id.json", () => {
    expect(pairs.length).toBeGreaterThanOrEqual(10);
    expect(pairs.map((p) => p.name)).toContain("core");
  });

  it.each(pairs)("$name pair has identical keys and non-empty string values", ({ enPath, idPath }) => {
    const enJson = JSON.parse(readFileSync(enPath, "utf8")) as unknown;
    const idJson = JSON.parse(readFileSync(idPath, "utf8")) as unknown;

    const enEntries = flattenKeys(enJson);
    const idEntries = flattenKeys(idJson);
    const enKeys = new Set(enEntries.map((e) => e.key));
    const idKeys = new Set(idEntries.map((e) => e.key));

    const missingInId = [...enKeys].filter((k) => !idKeys.has(k));
    const missingInEn = [...idKeys].filter((k) => !enKeys.has(k));
    expect({ missingInId, missingInEn }).toEqual({ missingInId: [], missingInEn: [] });

    const emptyEn = enEntries
      .filter((e) => typeof e.value === "string" && e.value.trim().length === 0)
      .map((e) => e.key);
    const emptyId = idEntries
      .filter((e) => typeof e.value === "string" && e.value.trim().length === 0)
      .map((e) => e.key);
    expect({ emptyEn, emptyId }).toEqual({ emptyEn: [], emptyId: [] });
  });

  it("scans client components for unexpected hardcoded English/Indonesian UI text outside allowlist", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith(".tsx")) files.push(full);
      }
    };
    walk("app");

    // Brand tokens, technical labels, and units intentionally kept literal in JSX.
    const allowedTokens = new Set([
      "Kisalora",
      "Model Context Protocol",
      "Claude Code",
      "Codex CLI",
      "Antigravity",
      "Dodo Payments",
      "fal.ai",
      "JSON",
      "MP4",
      "PNG",
      "WebP",
      "UTC",
      "USD",
      "EN",
      "ID",
      "V1",
      "V2",
      "V3",
      "V4",
      "A1",
      "A2",
      "A3",
      "A4",
      "C1",
      "T1",
      "T2",
    ]);

    const suspected: string[] = [];
    const jsxTextPattern = />([^<>{}\n]{12,})</g;
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      if (!src.includes('"use client"') && !src.includes("'use client'")) continue;
      for (const match of src.matchAll(jsxTextPattern)) {
        const text = match[1]!.trim();
        if (!text || !/[a-zA-Z]{4,}\s+[a-zA-Z]{3,}/.test(text)) continue;
        if (text.startsWith("//") || text.startsWith("/*") || text.includes("=>")) continue;
        if (allowedTokens.has(text)) continue;
        suspected.push(`${relative(process.cwd(), file)}: "${text.slice(0, 60)}"`);
      }
    }

    // Track current baseline count so regressions fail immediately without breaking on pre-existing strings.
    // Lower this ceiling as hardcoded literals are migrated into messages/*.json.
    expect(suspected.length, `Hardcoded client JSX strings:\n${suspected.slice(0, 30).join("\n")}`).toBeLessThanOrEqual(40);
  });
});
