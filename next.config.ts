import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const isDev = process.env.NODE_ENV !== "production";
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data: https:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
];

const nextConfig: NextConfig = {
  distDir: process.env.KISALORA_ENV === "test" ? ".next-test" : ".next",
  devIndicators: process.env.KISALORA_ENV === "test" ? false : undefined,
  output: process.env.KISALORA_STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingIncludes: {
    "/api/auth/\\[\\.\\.\\.all\\]": ["./modules/account/disposable-email/domains.txt", "./modules/account/disposable-email/LICENSE"],
  },
  serverExternalPackages: ["ioredis"],
  experimental: {
    agentFeedback: true,
    globalNotFound: true,
    authInterrupts: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  cacheHandlers: {
    remote: path.resolve("./lib/cache/next-cache-handler.cjs"),
  },
  cacheLife: {
    catalog: {
      stale: 300,
      revalidate: 300,
      expire: 900,
    },
    publicShowcase: {
      stale: 60,
      revalidate: 120,
      expire: 600,
    },
  },
  async headers() {
    const isStaging = process.env.KISALORA_ENV?.trim().toLowerCase() === "staging";
    return [
      {
        source: "/:path*",
        headers: isStaging
          ? [...securityHeaders, { key: "X-Robots-Tag", value: "noindex, nofollow" }]
          : securityHeaders,
      },
      {
        source: "/api/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default createNextIntlPlugin()(nextConfig);
