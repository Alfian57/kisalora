import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && (octets[2] === 0 || octets[2] === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && octets[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && octets[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const version = isIP(ip);
  if (version === 0) return true;
  if (version === 4) {
    const octets = parseIpv4(ip);
    return !octets || isPrivateIpv4(octets);
  }

  // IPv6 checks
  const withoutZone = ip.split("%")[0] ?? ip;
  if (withoutZone === "::" || withoutZone === "::1") return true;

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (withoutZone.startsWith("::ffff:")) {
    const tail = withoutZone.slice(7);
    const v4 = parseIpv4(tail);
    if (v4) return isPrivateIpv4(v4);
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1], 16);
      const lo = Number.parseInt(hexMatch[2], 16);
      return isPrivateIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
    }
    return true;
  }

  const firstHextet = Number.parseInt(withoutZone.split(":")[0] || "0", 16);
  if (Number.isNaN(firstHextet)) return true;
  if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((firstHextet & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (firstHextet === 0x0064 && withoutZone.startsWith("64:ff9b:")) return true; // NAT64
  if (firstHextet === 0x0100 && withoutZone.startsWith("100::")) return true; // 100::/64 discard
  if (firstHextet === 0x2001 && withoutZone.startsWith("2001:db8:")) return true; // Documentation
  if (firstHextet === 0x2001 && (withoutZone.startsWith("2001:0:") || withoutZone.startsWith("2001::"))) return true; // 2001::/32 Teredo
  if (firstHextet === 0x2002) return true; // 2002::/16 6to4
  return false;
}

export type DnsResolver = (hostname: string) => Promise<Array<{ address: string }>>;

const defaultResolver: DnsResolver = (hostname) => dnsLookup(hostname, { all: true });

async function resolveSafePublicHttpsUrl(
  rawUrl: string,
  allowedHostSuffixes: readonly string[],
  resolveDns: DnsResolver = defaultResolver,
): Promise<{ parsed: URL; addresses: Array<{ address: string }> }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid external URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("External URL must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("External URL must not contain embedded credentials.");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === "localhost" || isIP(hostname.replace(/^\[|\]$/g, "")) !== 0) {
    throw new Error("External URL hostname is not permitted.");
  }
  const hostAllowed = allowedHostSuffixes.some((suffix) => {
    const clean = suffix.trim().toLowerCase().replace(/^\./, "");
    return hostname === clean || hostname.endsWith(`.${clean}`);
  });
  if (!hostAllowed) {
    throw new Error("External URL host is not in the trusted allowlist.");
  }

  const addresses = await resolveDns(hostname);
  if (!addresses.length) {
    throw new Error("External URL hostname did not resolve.");
  }
  for (const record of addresses) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error("External URL resolved to a private or reserved network address.");
    }
  }
  return { parsed, addresses };
}

export async function assertSafePublicHttpsUrl(
  rawUrl: string,
  allowedHostSuffixes: readonly string[],
  resolveDns: DnsResolver = defaultResolver,
): Promise<URL> {
  const { parsed } = await resolveSafePublicHttpsUrl(rawUrl, allowedHostSuffixes, resolveDns);
  return parsed;
}

const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const SENSITIVE_REDIRECT_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "x-api-key",
  "xi-api-key",
]);

function stripSensitiveHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers) return undefined;
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(key.toLowerCase())) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export async function fetchSafePublicHttps(
  rawUrl: string,
  allowedHostSuffixes: readonly string[],
  options?: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
    resolveDns?: DnsResolver;
    maxRedirects?: number;
  },
): Promise<Response> {
  const resolveDns = options?.resolveDns ?? defaultResolver;
  const maxRedirects = options?.maxRedirects ?? 0;
  let currentUrl = rawUrl;
  let currentHeaders = options?.headers ? { ...options.headers } : undefined;

  for (let attempt = 0; attempt <= maxRedirects; attempt += 1) {
    const { parsed, addresses } = await resolveSafePublicHttpsUrl(currentUrl, allowedHostSuffixes, resolveDns);
    const pinned = addresses[0];
    if (!pinned || isPrivateOrReservedIp(pinned.address)) {
      throw new Error("External URL resolved to a private or reserved network address.");
    }
    const family = isIP(pinned.address);
    const response = await new Promise<{ status: number; headers: Headers; stream: Readable }>((resolve, reject) => {
      const req = httpsRequest(
        {
          protocol: "https:",
          hostname: parsed.hostname,
          port: parsed.port ? Number(parsed.port) : 443,
          path: `${parsed.pathname}${parsed.search}`,
          method: "GET",
          servername: parsed.hostname,
          headers: currentHeaders,
          signal: options?.signal,
          lookup: (_host, lookupOpts, cb) => {
            if (typeof lookupOpts === "object" && lookupOpts && "all" in lookupOpts && lookupOpts.all) {
              cb(null, [{ address: pinned.address, family }]);
            } else {
              cb(null, pinned.address, family);
            }
          },
        },
        (res) => {
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) headers.append(k, item);
            } else if (v !== undefined) {
              headers.set(k, v);
            }
          }
          resolve({ status: res.statusCode ?? 502, headers, stream: res });
        },
      );
      req.on("error", reject);
      req.end();
    });

    if (response.status >= 300 && response.status < 400 && response.status !== 304) {
      response.stream.resume();
      const location = response.headers.get("location");
      if (attempt >= maxRedirects || !location) {
        throw new Error("External URL redirect is not permitted.");
      }
      const nextParsed = new URL(location, parsed);
      if (nextParsed.origin !== parsed.origin) {
        currentHeaders = stripSensitiveHeaders(currentHeaders);
      }
      currentUrl = nextParsed.toString();
      continue;
    }

    if (NULL_BODY_STATUSES.has(response.status)) {
      response.stream.resume();
      return new Response(null, {
        status: response.status,
        headers: response.headers,
      });
    }

    const body = Readable.toWeb(response.stream) as ReadableStream<Uint8Array>;
    return new Response(body, {
      status: response.status,
      headers: response.headers,
    });
  }

  throw new Error("External URL exceeded maximum redirects.");
}
