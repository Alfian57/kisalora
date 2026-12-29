import { vi } from "vitest";

export const TEST_APP_ORIGIN = "http://127.0.0.1:3107";

export function jsonRequest(
  path: string,
  {
    method = "POST",
    body,
    origin = TEST_APP_ORIGIN,
    authorization,
    headers = {},
  }: {
    method?: string;
    body?: unknown;
    origin?: string | null;
    authorization?: string;
    headers?: Record<string, string>;
  } = {},
): Request {
  const reqHeaders = new Headers(headers);
  if (origin !== null) reqHeaders.set("origin", origin);
  if (authorization) reqHeaders.set("authorization", authorization);
  if (body !== undefined && !reqHeaders.has("content-type")) {
    reqHeaders.set("content-type", "application/json");
  }
  return new Request(`${TEST_APP_ORIGIN}${path}`, {
    method,
    headers: reqHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function stubTestOrigin() {
  vi.stubEnv("APP_URL", TEST_APP_ORIGIN);
}

export type MockSessionAccount = {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  emailVerified: boolean;
  mustChangePassword: boolean;
  locale: "en" | "id";
  image?: string | null;
} | null;

export function sessionFromAccount(account: MockSessionAccount) {
  return account
    ? {
        user: account,
        session: {
          id: `session-${account.id}`,
          userId: account.id,
          createdAt: new Date(),
        },
      }
    : null;
}
