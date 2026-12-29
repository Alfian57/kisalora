import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { accountBans, user } from "@/db/schema";
import { startTestDatabase } from "./database";

const authState = vi.hoisted(() => ({
  db: null as Database | null,
  session: null as null | { user: { id: string; role: string } },
  handlerCalls: [] as string[],
  credentialCalls: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!authState.db) throw new Error("Test database not started.");
    return authState.db;
  },
}));
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => authState.session,
    },
    handler: async (req: Request) => {
      const path = new URL(req.url).pathname;
      authState.handlerCalls.push(path);
      if (path === "/api/auth/update-user") {
        return new Response("Not Found", { status: 404 });
      }
      return Response.json({ ok: true, path });
    },
  }),
}));
vi.mock("@/lib/auth/verification-flow", () => ({
  handleCredentialAuth: async (req: Request) => {
    const path = new URL(req.url).pathname;
    authState.credentialCalls.push(path);
    if (path === "/api/auth/update-user") {
      return new Response("Not Found", { status: 404 });
    }
    return Response.json({ ok: true, path });
  },
}));

import { GET, POST } from "@/app/api/auth/[...all]/route";

describe("/api/auth/[...all] route gates (TEST-P0-5)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let bannedUserId: string;
  let adminUserId: string;
  let prevGate: string | undefined;

  beforeAll(async () => {
    setup = await startTestDatabase();
    authState.db = setup.db;
    const inserted = await setup.db
      .insert(user)
      .values([
        { name: "Banned User", email: "banned-auth@example.test", role: "user", emailVerified: true },
        { name: "Admin User", email: "admin-auth@example.test", role: "admin", emailVerified: true },
      ])
      .returning({ id: user.id });
    bannedUserId = inserted[0]!.id;
    adminUserId = inserted[1]!.id;

    await setup.db.insert(accountBans).values({
      userId: bannedUserId,
      bannedBy: adminUserId,
      reason: "Policy violation test ban",
    });
  });

  beforeEach(() => {
    prevGate = process.env.MAINTENANCE_GATE_FILE;
    delete process.env.MAINTENANCE_GATE_FILE;
    authState.session = null;
    authState.handlerCalls.length = 0;
    authState.credentialCalls.length = 0;
  });

  afterEach(() => {
    if (prevGate === undefined) delete process.env.MAINTENANCE_GATE_FILE;
    else process.env.MAINTENANCE_GATE_FILE = prevGate;
  });

  afterAll(async () => {
    authState.db = null;
    await setup?.close();
  });

  it("blocks /callback/google and POST mutations with 503 when maintenance gate is CLOSED", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kisalora-auth-gate-"));
    try {
      const gate = join(dir, "gate");
      await writeFile(gate, "CLOSED\n");
      process.env.MAINTENANCE_GATE_FILE = gate;

      const cbRes = await GET(new Request("http://localhost:3000/api/auth/callback/google?code=123"));
      expect(cbRes.status).toBe(503);

      const postRes = await POST(new Request("http://localhost:3000/api/auth/sign-in/email", { method: "POST" }));
      expect(postRes.status).toBe(503);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("allows banned users on unrestricted auth paths and blocks restricted paths with 403 ACCOUNT_BANNED", async () => {
    authState.session = { user: { id: bannedUserId, role: "user" } };

    for (const allowedPath of [
      "/api/auth/get-session",
      "/api/auth/sign-out",
      "/api/auth/sign-in/email",
      "/api/auth/reset-password",
    ]) {
      const res = await GET(new Request(`http://localhost:3000${allowedPath}`));
      expect(res.status, `GET ${allowedPath}`).toBe(200);
    }

    const blockedRes = await POST(new Request("http://localhost:3000/api/auth/change-email", { method: "POST" }));
    expect(blockedRes.status).toBe(403);
    expect(await blockedRes.json()).toMatchObject({ error: { code: "ACCOUNT_BANNED" } });

    // Admin is unaffected
    authState.session = { user: { id: adminUserId, role: "admin" } };
    const adminRes = await POST(new Request("http://localhost:3000/api/auth/change-email", { method: "POST" }));
    expect(adminRes.status).toBe(200);
  });

  it("returns 404 on disabled /api/auth/update-user endpoint", async () => {
    const res = await POST(new Request("http://localhost:3000/api/auth/update-user", { method: "POST" }));
    expect(res.status).toBe(404);
  });
});
