import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import nextConfigObj from "@/next.config";
import { serveUserAvatar } from "@/modules/asset/avatar";

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https:; media-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

describe("deployment nginx and application security headers", () => {
  const nginxTemplate = readFileSync("deploy/nginx.conf.template", "utf8");

  it("configures all baseline security headers and TLS hardening in nginx.conf.template", () => {
    expect(nginxTemplate).toContain("server_tokens off;");
    expect(nginxTemplate).toContain("ssl_protocols TLSv1.2 TLSv1.3;");
    expect(nginxTemplate).toContain('add_header Strict-Transport-Security "max-age=31536000" always;');
    expect(nginxTemplate).toContain('add_header X-Content-Type-Options "nosniff" always;');
    expect(nginxTemplate).toContain('add_header Referrer-Policy "strict-origin-when-cross-origin" always;');
    expect(nginxTemplate).toContain('add_header X-Frame-Options "DENY" always;');
    expect(nginxTemplate).toContain('add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;');
    expect(nginxTemplate).toContain(`add_header Content-Security-Policy "${EXPECTED_CSP}" always;`);
  });

  it("hides duplicate upstream security headers in nginx so each response emits one authoritative set", () => {
    for (const header of [
      "X-Content-Type-Options",
      "Referrer-Policy",
      "X-Frame-Options",
      "Permissions-Policy",
      "Content-Security-Policy",
    ]) {
      expect(nginxTemplate).toContain(`proxy_hide_header ${header};`);
    }
  });

  it("blocks direct external access to private media and prevents symlink traversal in nginx", () => {
    const privateBlock = nginxTemplate.match(/location \^~ \/_private_media\/ \{[\s\S]*?\}/)?.[0] ?? "";
    expect(privateBlock).toContain("internal;");
    expect(privateBlock).toContain("alias /srv/kisalora/storage/users/;");
    expect(privateBlock).toContain("disable_symlinks on from=/srv/kisalora/storage/users/;");
  });

  it("sets Cloudflare-safe client_max_body_size, FFmpeg proxy timeouts, and blocks /api/internal/ publicly", () => {
    expect(nginxTemplate).toContain("client_max_body_size 95m;");
    expect(nginxTemplate).toContain("proxy_read_timeout 120s;");
    expect(nginxTemplate).toContain("proxy_read_timeout 180s;");
    expect(nginxTemplate).toContain("nle-export");
    expect(nginxTemplate).toContain("seamless-loop");
    const internalBlock = nginxTemplate.match(/location \^~ \/api\/internal\/ \{[\s\S]*?\}/)?.[0] ?? "";
    expect(internalBlock).toContain("return 404;");
  });

  it("emits X-Content-Type-Options: nosniff in application download and media handlers", () => {
    const assetService = readFileSync("modules/asset/service.ts", "utf8");
    const avatarService = readFileSync("modules/asset/avatar.ts", "utf8");
    const zipRoute = readFileSync("app/api/v1/universes/[id]/assets/zip/route.ts", "utf8");
    const portableRoute = readFileSync("app/api/v1/universes/[id]/exports/portable/route.ts", "utf8");
    const nleExportRoute = readFileSync("app/api/v1/stories/[id]/timeline/nle-export/route.ts", "utf8");

    expect(typeof serveUserAvatar).toBe("function");
    expect(assetService).toContain('"X-Content-Type-Options": "nosniff"');
    expect(avatarService).toContain('"X-Content-Type-Options": "nosniff"');
    expect(zipRoute).toContain('"X-Content-Type-Options": "nosniff"');
    expect(portableRoute).toContain('"X-Content-Type-Options": "nosniff"');
    expect(nleExportRoute).toContain('"X-Content-Type-Options": "nosniff"');
  });

  it("returns aligned app-level security headers and CSP from next.config.ts headers()", async () => {
    expect(typeof nextConfigObj.headers).toBe("function");
    const rules = await nextConfigObj.headers!();
    const globalRule = rules.find((rule) => rule.source === "/:path*");
    expect(globalRule).toBeDefined();
    const headerMap = new Map(globalRule!.headers.map((h) => [h.key, h.value]));

    expect(headerMap.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headerMap.get("X-Frame-Options")).toBe("DENY");
    expect(headerMap.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(headerMap.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
    const csp = headerMap.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });
});
