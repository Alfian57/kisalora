import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  generationJobs,
  generationQuotes,
  projectFolders,
  renderJobs,
  storedImages,
  user,
} from "@/db/schema";
import { imageFiles } from "@/modules/asset/storage";
import { createCheckout, simulateCheckout } from "@/modules/billing/service";
import { createMcpToken } from "@/modules/mcp/tokens";
import { createDialogueLine } from "@/modules/story/dialogue";
import { createCharacter, createLocation } from "@/modules/story/references";
import { createScene, createShot, createStory } from "@/modules/story/service";
import { createCharacterRelationship } from "@/modules/story/relationships";
import { relationshipInput } from "@/modules/story/relationship-contracts";
import { createUserTicket } from "@/modules/support/tickets";
import { createTicketSchema } from "@/modules/support/ticket-contracts";
import { emptyComposition } from "@/modules/timeline/composition";
import { acceptInvitation, createInvitation } from "@/modules/universe/collaboration";
import { createUniverse } from "@/modules/universe/service";
import { createLocationConnection } from "@/modules/world/places";
import { locationConnectionInput } from "@/modules/world/place-contracts";
import { createWorldRecord } from "@/modules/world/service";
import { ADMIN_REAUTH_COOKIE_NAME, createAdminReauthCookieValue } from "@/lib/auth/admin-reauth";
import { startTestDatabase } from "./database";
import { jsonRequest, sessionFromAccount, stubTestOrigin, type MockSessionAccount } from "./http-harness";
import {
  HTTP_METHODS,
  MUTATION_METHODS,
  PUBLIC_OR_ALTERNATE_AUTH_ROUTES,
  buildRouteParams,
  buildRouteUrlPath,
  discoverApiV1RouteFiles,
  type HttpMethod,
} from "./api-route-inventory";

vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: <T extends (...args: never[]) => unknown>(fn: T) => fn };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => {
      if (name === ADMIN_REAUTH_COOKIE_NAME && state.adminReauth && state.account?.role === "admin") {
        return {
          name,
          value: createAdminReauthCookieValue(state.account.id, `session-${state.account.id}`),
        };
      }
      return undefined;
    },
    set: () => undefined,
    delete: () => undefined,
    getAll: () => [],
  }),
}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => undefined };
});

const state = vi.hoisted(() => ({
  db: null as Database | null,
  account: null as MockSessionAccount,
  adminReauth: true,
}));

vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => sessionFromAccount(state.account),
    },
  }),
}));

import * as universeRoute from "@/app/api/v1/universes/[id]/route";
import * as universesRoute from "@/app/api/v1/universes/route";
import * as archiveRoute from "@/app/api/v1/universes/[id]/archive/route";
import * as restoreRoute from "@/app/api/v1/universes/[id]/restore/route";
import * as collaboratorsRoute from "@/app/api/v1/universes/[id]/collaborators/route";
import * as charactersRoute from "@/app/api/v1/universes/[id]/characters/route";
import * as locationsRoute from "@/app/api/v1/universes/[id]/locations/route";
import * as storiesRoute from "@/app/api/v1/universes/[id]/stories/route";
import * as assetsRoute from "@/app/api/v1/universes/[id]/assets/route";
import * as mediaRoute from "@/app/api/v1/universes/[id]/media/route";
import * as exportsRoute from "@/app/api/v1/universes/[id]/exports/route";
import * as portfolioRoute from "@/app/api/v1/universes/[id]/portfolio/route";
import * as preferencesRoute from "@/app/api/v1/universes/[id]/preferences/route";
import * as relationshipsRoute from "@/app/api/v1/universes/[id]/relationships/route";
import * as placeConnectionsRoute from "@/app/api/v1/universes/[id]/place-connections/route";
import * as worldRecordsRoute from "@/app/api/v1/universes/[id]/world-records/route";
import * as charVersionsRoute from "@/app/api/v1/characters/[id]/versions/route";
import * as charHistoryRoute from "@/app/api/v1/characters/[id]/history/route";
import * as charPersonaRoute from "@/app/api/v1/characters/[id]/persona/route";
import * as locVersionsRoute from "@/app/api/v1/locations/[id]/versions/route";
import * as locHistoryRoute from "@/app/api/v1/locations/[id]/history/route";
import * as storyRoute from "@/app/api/v1/stories/[id]/route";
import * as storyHistoryRoute from "@/app/api/v1/stories/[id]/history/route";
import * as storyDialogueRoute from "@/app/api/v1/stories/[id]/dialogue/route";
import * as storyScenesRoute from "@/app/api/v1/stories/[id]/scenes/route";
import * as storyTimelineRoute from "@/app/api/v1/stories/[id]/timeline/route";
import * as timelineMediaRoute from "@/app/api/v1/stories/[id]/timeline/media/route";
import * as timelineHistoryRoute from "@/app/api/v1/stories/[id]/timeline/history/route";
import * as sceneShotsRoute from "@/app/api/v1/scenes/[id]/shots/route";
import * as shotRoute from "@/app/api/v1/shots/[id]/route";
import * as dialogueRoute from "@/app/api/v1/dialogue/[id]/route";
import * as assetMetaRoute from "@/app/api/v1/assets/[id]/route";
import * as assetContentRoute from "@/app/api/v1/assets/[id]/content/route";
import * as assetHistoryRoute from "@/app/api/v1/assets/[id]/history/route";
import * as worldRecordHistoryRoute from "@/app/api/v1/world-records/[id]/history/route";
import * as genQuoteRoute from "@/app/api/v1/generation/quote/route";
import * as genJobsRoute from "@/app/api/v1/generation/jobs/route";
import * as genJobDetailRoute from "@/app/api/v1/generation/jobs/[id]/route";
import * as genStatusRoute from "@/app/api/v1/generation/status/route";
import * as renderJobsRoute from "@/app/api/v1/render/jobs/route";
import * as renderJobDetailRoute from "@/app/api/v1/render/jobs/[id]/route";
import * as billingUsageRoute from "@/app/api/v1/billing/usage/route";
import * as billingLedgerRoute from "@/app/api/v1/billing/ledger/route";
import * as billingCheckoutDetailRoute from "@/app/api/v1/billing/checkout/[id]/route";
import * as billingCheckoutRoute from "@/app/api/v1/billing/checkout/route";
import * as billingCancelRoute from "@/app/api/v1/billing/cancel/route";
import * as sceneQuoteRoute from "@/app/api/v1/stories/[id]/generate-scene/quote/route";
import * as refGenerateRoute from "@/app/api/v1/character-versions/[id]/references/generate/route";
import * as userAvatarRoute from "@/app/api/v1/users/[id]/avatar/route";
import * as adminCreditsRoute from "@/app/api/v1/admin/accounts/[id]/credits/route";
import * as ticketsRoute from "@/app/api/v1/tickets/route";
import * as ticketDetailRoute from "@/app/api/v1/tickets/[ticketId]/route";
import * as folderDetailRoute from "@/app/api/v1/me/project-folders/[id]/route";
import * as mcpTokensRoute from "@/app/api/v1/me/mcp-tokens/route";
import * as meRoute from "@/app/api/v1/me/route";
import * as adminOverviewRoute from "@/app/api/v1/admin/overview/route";
import * as adminAccountsRoute from "@/app/api/v1/admin/accounts/route";
import * as adminModelsRoute from "@/app/api/v1/admin/models/route";
import * as adminPlansRoute from "@/app/api/v1/admin/plans/route";
import * as adminVouchersRoute from "@/app/api/v1/admin/vouchers/route";
import * as adminTemplatesRoute from "@/app/api/v1/admin/templates/route";
import * as adminTicketsRoute from "@/app/api/v1/admin/tickets/route";
import * as adminPortfolioRoute from "@/app/api/v1/admin/portfolio/route";
import * as adminAuditLogsRoute from "@/app/api/v1/admin/audit-logs/route";
import * as adminSupportChatRoute from "@/app/api/v1/admin/support-chat/route";
import * as adminSupportChatLogsRoute from "@/app/api/v1/admin/support-chat/logs/route";

type RoleKey = "unauth" | "stranger" | "editor" | "reviewer" | "owner" | "admin" | "restrictedAdmin";

type MatrixCase = {
  label: string;
  call: () => Promise<Response>;
  expected: Partial<Record<RoleKey, number[]>>;
};

function paramsCtx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

function tokenFromInvitePath(invitePath: string): string {
  return invitePath.split("/").pop()!;
}

// Minimal valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("API v1 table-driven authorization matrix (owner, editor, reviewer, stranger, admin)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  const roles = {} as Record<RoleKey, MockSessionAccount>;
  const ids = {} as {
    universeId: string;
    universeRevision: number;
    characterId: string;
    character2Id: string;
    characterVersionId: string;
    locationId: string;
    location2Id: string;
    locationVersionId: string;
    worldRecordId: string;
    relationshipId: string;
    connectionId: string;
    storyId: string;
    storyRevision: number;
    sceneId: string;
    shotId: string;
    dialogueId: string;
    assetId: string;
    genJobId: string;
    renderJobId: string;
    checkoutId: string;
    ticketId: string;
    folderId: string;
    mcpTokenId: string;
  };

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    stubTestOrigin();

    const createdUsers = await setup.db
      .insert(user)
      .values([
        { name: "Matrix Owner", email: "matrix-owner@example.test", role: "user", emailVerified: true },
        { name: "Matrix Stranger", email: "matrix-stranger@example.test", role: "user", emailVerified: true },
        { name: "Matrix Editor", email: "matrix-editor@example.test", role: "user", emailVerified: true },
        { name: "Matrix Reviewer", email: "matrix-reviewer@example.test", role: "user", emailVerified: true },
        { name: "Matrix Admin", email: "matrix-admin@example.test", role: "admin", emailVerified: true },
        { name: "Matrix Restricted Admin", email: "matrix-radmin@example.test", role: "admin", emailVerified: true, mustChangePassword: true },
      ])
      .returning();

    roles.unauth = null;
    roles.owner = { ...createdUsers[0]!, locale: "en" };
    roles.stranger = { ...createdUsers[1]!, locale: "en" };
    roles.editor = { ...createdUsers[2]!, locale: "en" };
    roles.reviewer = { ...createdUsers[3]!, locale: "en" };
    roles.admin = { ...createdUsers[4]!, locale: "en" };
    roles.restrictedAdmin = { ...createdUsers[5]!, locale: "en" };

    // Upgrade owner to Studio so paid features (render, generation, exports, collaboration) pass entitlement checks
    const studioCheckout = await createCheckout(
      setup.db,
      roles.owner.id,
      { kind: "subscription", code: "studio" },
      `matrix-studio-${randomUUID()}`,
    );
    await simulateCheckout(setup.db, roles.owner.id, studioCheckout.id, "confirm");

    const universe = await createUniverse(roles.owner.id, {
      name: "Shared Matrix Universe",
      description: "Owner private world",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "blank",
    });
    ids.universeId = universe.id;
    ids.universeRevision = universe.revision;

    // Invite & accept editor and reviewer collaborators
    const editorInvite = await createInvitation(roles.owner.id, ids.universeId, { email: roles.editor.email, role: "editor" }, "en");
    await acceptInvitation(roles.editor.id, tokenFromInvitePath(editorInvite.invitePath));
    const reviewerInvite = await createInvitation(roles.owner.id, ids.universeId, { email: roles.reviewer.email, role: "reviewer" }, "en");
    await acceptInvitation(roles.reviewer.id, tokenFromInvitePath(reviewerInvite.invitePath));

    const char1 = await createCharacter(roles.owner.id, ids.universeId, {
      name: "Elara",
      identity: "Archivist",
      appearance: "Green cloak",
      label: "Base",
      imageId: null,
    });
    const char2 = await createCharacter(roles.owner.id, ids.universeId, {
      name: "Kael",
      identity: "Scout",
      appearance: "Leather coat",
      label: "Base",
      imageId: null,
    });
    ids.characterId = char1.id;
    ids.character2Id = char2.id;
    ids.characterVersionId = char1.versionId;

    const loc1 = await createLocation(roles.owner.id, ids.universeId, {
      name: "Verdant Library",
      description: "Sunlit hall",
      imageId: null,
    });
    const loc2 = await createLocation(roles.owner.id, ids.universeId, {
      name: "Clock Tower",
      description: "Tall stone spire",
      imageId: null,
    });
    ids.locationId = loc1.id;
    ids.location2Id = loc2.id;
    ids.locationVersionId = loc1.versionId;

    const record = await createWorldRecord(roles.owner.id, ids.universeId, {
      kind: "lore",
      title: "Founding Charter",
      description: "Original rules",
      referenceId: null,
      medium: "", palette: "", camera: "", mood: "", lighting: "", aspectRatio: "", constraints: "", chronology: "",
    });
    ids.worldRecordId = record.id;

    const rel = await createCharacterRelationship(
      roles.owner.id,
      ids.universeId,
      relationshipInput.parse({
        sourceCharacterId: ids.characterId,
        targetCharacterId: ids.character2Id,
        label: "Trusted allies",
      }),
    );
    ids.relationshipId = rel.id;

    const conn = await createLocationConnection(
      roles.owner.id,
      ids.universeId,
      locationConnectionInput.parse({
        sourceLocationId: ids.locationId,
        targetLocationId: ids.location2Id,
        label: "Stone bridge",
      }),
    );
    ids.connectionId = conn.id;

    const story = await createStory(roles.owner.id, ids.universeId, { title: "Opening", synopsis: "Pilot" });
    ids.storyId = story.id;
    ids.storyRevision = story.revision;
    const scene = await createScene(roles.owner.id, ids.storyId, {
      title: "Act 1",
      summary: "Arrival",
      locationVersionId: ids.locationVersionId,
    });
    ids.sceneId = scene.id;
    const shot = await createShot(roles.owner.id, ids.sceneId, {
      title: "Shot 1",
      action: "Walk in",
      camera: "Wide",
      durationMs: 2000,
      characterVersionId: ids.characterVersionId,
    });
    ids.shotId = shot.id;
    const line = await createDialogueLine(roles.owner.id, ids.storyId, {
      shotId: ids.shotId,
      speaker: "Elara",
      text: "The archive is open.",
      spokenLanguage: "en",
      voiceProfileCode: "default",
      voiceProfileVersion: 1,
      startMs: 0,
      endMs: 1500,
    });
    ids.dialogueId = line.id;

    // Ready private image asset on disk
    const assetId = randomUUID();
    const files = await imageFiles(roles.owner.id, ids.universeId, assetId, true);
    await writeFile(files.original, TINY_PNG);
    await setup.db.insert(storedImages).values({
      id: assetId,
      ownerUserId: roles.owner.id,
      universeId: ids.universeId,
      assetType: "image",
      originalName: "ref.png",
      mime: "image/png",
      bytes: TINY_PNG.byteLength,
      sha256: "0".repeat(64),
      width: 1,
      height: 1,
      readyAt: new Date(),
    });
    ids.assetId = assetId;

    // Generation quote & job owned by owner
    const [quote] = await setup.db
      .insert(generationQuotes)
      .values({
        ownerUserId: roles.owner.id,
        universeId: ids.universeId,
        kind: "image",
        modelCode: "image-draft",
        modelVersion: 1,
        credits: 4,
        prompt: "Draft sky",
        parameters: { prompt: "Draft sky" },
        estimatedStorageBytes: 50_000,
        expiresAt: new Date(Date.now() + 600_000),
      })
      .returning({ id: generationQuotes.id });
    const [genJob] = await setup.db
      .insert(generationJobs)
      .values({
        ownerUserId: roles.owner.id,
        universeId: ids.universeId,
        quoteId: quote!.id,
        idempotencyKey: `matrix-gen-${randomUUID()}`,
        status: "COMPLETED",
      })
      .returning({ id: generationJobs.id });
    ids.genJobId = genJob!.id;

    // Render job owned by owner
    const [rndAsset] = await setup.db
      .insert(storedImages)
      .values({
        ownerUserId: roles.owner.id,
        universeId: ids.universeId,
        assetType: "video",
        mime: "video/mp4",
        bytes: 1024,
      })
      .returning({ id: storedImages.id });
    const [rndJob] = await setup.db
      .insert(renderJobs)
      .values({
        ownerUserId: roles.owner.id,
        universeId: ids.universeId,
        outputAssetId: rndAsset!.id,
        idempotencyKey: `matrix-rnd-${randomUUID()}`,
        status: "QUEUED",
        manifest: {
          schemaVersion: 2,
          storyId: ids.storyId,
          revision: 1,
          range: { startMs: 0, endMs: 1000 },
          width: 1280,
          height: 720,
          durationMs: 1000,
          composition: emptyComposition(),
        },
      })
      .returning({ id: renderJobs.id });
    ids.renderJobId = rndJob!.id;

    // Reuse confirmed studio checkout intent owned by owner
    ids.checkoutId = studioCheckout.id;

    // Ticket owned by owner
    const ticket = await createUserTicket(
      roles.owner.id,
      createTicketSchema.parse({
        category: "technical",
        subject: "Matrix ticket",
        body: "Private owner ticket body",
      }),
    );
    ids.ticketId = ticket.id;

    // Folder & MCP token owned by owner
    const [folder] = await setup.db
      .insert(projectFolders)
      .values({ userId: roles.owner.id, name: "Matrix Folder" })
      .returning({ id: projectFolders.id });
    ids.folderId = folder!.id;

    const mcp = await createMcpToken(roles.owner.id, { name: "Matrix token", scopes: ["read"] });
    ids.mcpTokenId = mcp.summary.id;
  });

  afterAll(async () => {
    state.db = null;
    state.account = null;
    await setup?.close();
  });

  const universeCases = (): MatrixCase[] => [
    // Shareable READ routes: owner, editor, reviewer => 200; stranger => 404; unauth => 401
    {
      label: "GET /api/v1/universes/[id]",
      call: () => universeRoute.GET(jsonRequest(`/api/v1/universes/${ids.universeId}`, { method: "GET" }), paramsCtx({ id: ids.universeId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/universes/[id]/characters",
      call: () => charactersRoute.GET(jsonRequest(`/api/v1/universes/${ids.universeId}/characters`, { method: "GET" }), paramsCtx({ id: ids.universeId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/universes/[id]/locations",
      call: () => locationsRoute.GET(jsonRequest(`/api/v1/universes/${ids.universeId}/locations`, { method: "GET" }), paramsCtx({ id: ids.universeId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/universes/[id]/stories",
      call: () => storiesRoute.GET(jsonRequest(`/api/v1/universes/${ids.universeId}/stories`, { method: "GET" }), paramsCtx({ id: ids.universeId })),
      // Filters via universeAccessCondition: stranger gets 200 with [] (no leakage verified below)
      expected: { unauth: [401], stranger: [200], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/universes/[id]/assets",
      call: () => assetsRoute.GET(jsonRequest(`/api/v1/universes/${ids.universeId}/assets`, { method: "GET" }), paramsCtx({ id: ids.universeId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/universes/[id]/relationships",
      call: () => relationshipsRoute.GET(jsonRequest(`/api/v1/universes/${ids.universeId}/relationships`, { method: "GET" }), paramsCtx({ id: ids.universeId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/universes/[id]/place-connections",
      call: () => placeConnectionsRoute.GET(jsonRequest(`/api/v1/universes/${ids.universeId}/place-connections`, { method: "GET" }), paramsCtx({ id: ids.universeId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/characters/[id]/history",
      call: () => charHistoryRoute.GET(jsonRequest(`/api/v1/characters/${ids.characterId}/history`, { method: "GET" }), paramsCtx({ id: ids.characterId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/locations/[id]/history",
      call: () => locHistoryRoute.GET(jsonRequest(`/api/v1/locations/${ids.locationId}/history`, { method: "GET" }), paramsCtx({ id: ids.locationId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/world-records/[id]/history",
      call: () => worldRecordHistoryRoute.GET(jsonRequest(`/api/v1/world-records/${ids.worldRecordId}/history`, { method: "GET" }), paramsCtx({ id: ids.worldRecordId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/stories/[id]/history",
      call: () => storyHistoryRoute.GET(jsonRequest(`/api/v1/stories/${ids.storyId}/history`, { method: "GET" }), paramsCtx({ id: ids.storyId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/stories/[id]/dialogue",
      call: () => storyDialogueRoute.GET(jsonRequest(`/api/v1/stories/${ids.storyId}/dialogue`, { method: "GET" }), paramsCtx({ id: ids.storyId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/stories/[id]/timeline",
      call: () => storyTimelineRoute.GET(jsonRequest(`/api/v1/stories/${ids.storyId}/timeline`, { method: "GET" }), paramsCtx({ id: ids.storyId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/stories/[id]/timeline/media",
      call: () => timelineMediaRoute.GET(jsonRequest(`/api/v1/stories/${ids.storyId}/timeline/media`, { method: "GET" }), paramsCtx({ id: ids.storyId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/stories/[id]/timeline/history",
      call: () => timelineHistoryRoute.GET(jsonRequest(`/api/v1/stories/${ids.storyId}/timeline/history`, { method: "GET" }), paramsCtx({ id: ids.storyId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/assets/[id]/history",
      call: () => assetHistoryRoute.GET(jsonRequest(`/api/v1/assets/${ids.assetId}/history`, { method: "GET" }), paramsCtx({ id: ids.assetId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/assets/[id]/content",
      call: () => assetContentRoute.GET(jsonRequest(`/api/v1/assets/${ids.assetId}/content`, { method: "GET" }), paramsCtx({ id: ids.assetId })),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },

    // Creative WRITE routes: owner & editor => 2xx; reviewer => 404 (READ-ONLY!); stranger => 404
    {
      label: "POST /api/v1/universes/[id]/characters",
      call: () =>
        charactersRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/characters`, {
            body: { name: "Role Test Char", identity: "Tester", appearance: "", label: "", imageId: null },
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/locations",
      call: () =>
        locationsRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/locations`, {
            body: { name: "Role Test Loc", description: "Hall", imageId: null },
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/world-records",
      call: () =>
        worldRecordsRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/world-records`, {
            body: { kind: "lore", title: "Role Lore", description: "Note", referenceId: null },
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/stories",
      call: () =>
        storiesRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/stories`, {
            body: { title: "Role Story", synopsis: "Test" },
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "POST /api/v1/stories/[id]/scenes",
      call: () =>
        storyScenesRoute.POST(
          jsonRequest(`/api/v1/stories/${ids.storyId}/scenes`, {
            body: { title: "Role Scene", summary: "Summary", locationVersionId: null },
          }),
          paramsCtx({ id: ids.storyId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "POST /api/v1/scenes/[id]/shots",
      call: () =>
        sceneShotsRoute.POST(
          jsonRequest(`/api/v1/scenes/${ids.sceneId}/shots`, {
            body: { title: "Role Shot", action: "Look around", camera: "Close", durationMs: 1200, characterVersionId: null },
          }),
          paramsCtx({ id: ids.sceneId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "POST /api/v1/stories/[id]/dialogue",
      call: () =>
        storyDialogueRoute.POST(
          jsonRequest(`/api/v1/stories/${ids.storyId}/dialogue`, {
            body: {
              shotId: ids.shotId,
              speaker: "Elara",
              text: "Checking permissions.",
              spokenLanguage: "en",
              voiceProfileCode: "default",
              voiceProfileVersion: 1,
              startMs: 0,
              endMs: 1000,
            },
          }),
          paramsCtx({ id: ids.storyId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "POST /api/v1/characters/[id]/versions",
      call: () =>
        charVersionsRoute.POST(
          jsonRequest(`/api/v1/characters/${ids.characterId}/versions`, {
            body: { label: "Rev", identity: "Archivist", appearance: "", imageId: null, activate: false },
          }),
          paramsCtx({ id: ids.characterId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "POST /api/v1/locations/[id]/versions",
      call: () =>
        locVersionsRoute.POST(
          jsonRequest(`/api/v1/locations/${ids.locationId}/versions`, {
            body: { description: "Updated hall", imageId: null },
          }),
          paramsCtx({ id: ids.locationId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [201], owner: [201], admin: [403] },
    },
    {
      label: "PATCH /api/v1/assets/[id]",
      call: () =>
        assetMetaRoute.PATCH(
          jsonRequest(`/api/v1/assets/${ids.assetId}`, {
            method: "PATCH",
            body: { title: "Updated Ref", tags: ["test"] },
          }),
          paramsCtx({ id: ids.assetId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "PATCH /api/v1/characters/[id]/persona",
      call: () =>
        charPersonaRoute.PATCH(
          jsonRequest(`/api/v1/characters/${ids.characterId}/persona`, {
            method: "PATCH",
            body: { revision: 999, persona: { archetype: "Archivist", voiceTone: "Calm" } },
          }),
          paramsCtx({ id: ids.characterId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [409], owner: [409], admin: [403] },
    },

    // Owner-only universe lifecycle, collaboration, media upload, generation, render, export, portfolio
    {
      label: "GET /api/v1/universes/[id]/collaborators",
      call: () => collaboratorsRoute.GET(jsonRequest(`/api/v1/universes/${ids.universeId}/collaborators`, { method: "GET" }), paramsCtx({ id: ids.universeId })),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/collaborators",
      call: () =>
        collaboratorsRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/collaborators`, {
            body: { email: `new-invite-${randomUUID().slice(0, 6)}@example.test`, role: "reviewer" },
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [201], admin: [403] },
    },
    {
      label: "PATCH /api/v1/universes/[id]",
      call: () =>
        universeRoute.PATCH(
          jsonRequest(`/api/v1/universes/${ids.universeId}`, {
            method: "PATCH",
            body: { name: "Renamed", revision: 999 },
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      // 409 REVISION_CONFLICT proves owner passed authz and reached domain check; others get 404
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [409], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/archive",
      call: () =>
        archiveRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/archive`, { body: {} }),
          paramsCtx({ id: ids.universeId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/restore",
      call: () =>
        restoreRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/restore`, { body: {} }),
          paramsCtx({ id: ids.universeId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/media",
      call: () =>
        mediaRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/media?type=video`, {
            headers: { "content-type": "multipart/form-data; boundary=x" },
            body: undefined,
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      // Owner passes authz and hits upload validation (400/415); others get 401/403/404
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [400, 415], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/portfolio",
      call: () =>
        portfolioRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/portfolio`, {
            body: { title: "Matrix Entry", preview: "Safe preview text", published: false },
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      // Owner passes authz and hits profile-required or succeeds (201/409); others get 401/403/404
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [201, 409], admin: [403] },
    },
    {
      label: "POST /api/v1/stories/[id]/generate-scene/quote (valid payload)",
      call: () =>
        sceneQuoteRoute.POST(
          jsonRequest(`/api/v1/stories/${ids.storyId}/generate-scene/quote`, {
            body: {
              prompt: "Auth matrix scene test",
              modelCode: "llm-qwen-flash",
              shotCount: 2,
              tone: "cinematic",
              pacing: "balanced",
              language: "en",
              locationVersionId: null,
              characterVersionIds: [],
              includeDialogue: false,
            },
          }),
          paramsCtx({ id: ids.storyId }),
        ),
      // Owner-only AI generation: stranger/reviewer/editor must receive 404, admin 403, owner passes authz (200/403 plan)
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200, 403], admin: [403] },
    },
    {
      label: "POST /api/v1/character-versions/[id]/references/generate (valid payload)",
      call: () =>
        refGenerateRoute.POST(
          jsonRequest(`/api/v1/character-versions/${ids.characterVersionId}/references/generate`, {
            body: { slot: "masterSheet" },
            headers: { "Idempotency-Key": `matrix-ref-${randomUUID()}` },
          }),
          paramsCtx({ id: ids.characterVersionId }),
        ),
      // Owner-only AI generation: stranger/reviewer/editor must receive 404, admin 403
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [202, 402, 403, 429], admin: [403] },
    },
    {
      label: "POST /api/v1/billing/checkout (valid payload)",
      call: () =>
        billingCheckoutRoute.POST(
          jsonRequest("/api/v1/billing/checkout", {
            body: { kind: "topup", code: "small" },
            headers: { "Idempotency-Key": `matrix-co-${randomUUID()}` },
          }),
        ),
      expected: { unauth: [401], admin: [403], owner: [201, 403] },
    },
    {
      label: "POST /api/v1/billing/cancel",
      call: () => billingCancelRoute.POST(jsonRequest("/api/v1/billing/cancel", { body: {} })),
      expected: { unauth: [401], admin: [403], owner: [200, 409] },
    },
    {
      label: "GET /api/v1/generation/jobs/[id]",
      call: () => genJobDetailRoute.GET(jsonRequest(`/api/v1/generation/jobs/${ids.genJobId}`, { method: "GET" }), paramsCtx({ id: ids.genJobId })),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "POST /api/v1/generation/quote",
      call: () =>
        genQuoteRoute.POST(
          jsonRequest("/api/v1/generation/quote", {
            body: { universeId: ids.universeId, kind: "image", modelCode: "image-draft", parameters: { prompt: "Sunset sky" } },
          }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/render/jobs/[id]",
      call: () => renderJobDetailRoute.GET(jsonRequest(`/api/v1/render/jobs/${ids.renderJobId}`, { method: "GET" }), paramsCtx({ id: ids.renderJobId })),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/billing/checkout/[id]",
      call: () => billingCheckoutDetailRoute.GET(jsonRequest(`/api/v1/billing/checkout/${ids.checkoutId}`, { method: "GET" }), paramsCtx({ id: ids.checkoutId })),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/billing/usage",
      call: () => billingUsageRoute.GET(),
      expected: { unauth: [401], stranger: [200], owner: [200], admin: [403], restrictedAdmin: [403] },
    },
    {
      label: "GET /api/v1/billing/ledger",
      call: () => billingLedgerRoute.GET(jsonRequest("/api/v1/billing/ledger", { method: "GET" })),
      expected: { unauth: [401], stranger: [200], owner: [200], admin: [403], restrictedAdmin: [403] },
    },
    {
      label: "GET /api/v1/tickets/[ticketId]",
      call: () => ticketDetailRoute.GET(jsonRequest(`/api/v1/tickets/${ids.ticketId}`, { method: "GET" }), paramsCtx({ ticketId: ids.ticketId })),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "PATCH /api/v1/me/project-folders/[id]",
      call: () =>
        folderDetailRoute.PATCH(
          jsonRequest(`/api/v1/me/project-folders/${ids.folderId}`, { method: "PATCH", body: { name: "Hijacked" } }),
          paramsCtx({ id: ids.folderId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [404], owner: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/me",
      call: () => meRoute.GET(),
      expected: { unauth: [401], owner: [200], stranger: [200], admin: [403], restrictedAdmin: [403] },
    },
    {
      label: "GET /api/v1/me/mcp-tokens",
      call: () => mcpTokensRoute.GET(),
      expected: { unauth: [401], owner: [200], stranger: [200], admin: [403], restrictedAdmin: [403] },
    },
    {
      label: "GET /api/v1/universes",
      call: () => universesRoute.GET(jsonRequest("/api/v1/universes", { method: "GET" })),
      expected: { unauth: [401], owner: [200], editor: [200], reviewer: [200], stranger: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/generation/jobs",
      call: () => genJobsRoute.GET(jsonRequest("/api/v1/generation/jobs", { method: "GET" })),
      expected: { unauth: [401], owner: [200], stranger: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/generation/status",
      call: () => genStatusRoute.GET(jsonRequest(`/api/v1/generation/status?universeId=${ids.universeId}`, { method: "GET" })),
      // Owner-only: prevents leaking owner's credit balance, planCode, limits, and usage to collaborators.
      expected: { unauth: [401], owner: [200], stranger: [404], reviewer: [404], editor: [404], admin: [403] },
    },
    {
      label: "GET /api/v1/render/jobs",
      call: () => renderJobsRoute.GET(jsonRequest("/api/v1/render/jobs", { method: "GET" })),
      expected: { unauth: [401], owner: [200], stranger: [200], admin: [403] },
    },
    {
      label: "GET /api/v1/tickets",
      call: () => ticketsRoute.GET(jsonRequest("/api/v1/tickets", { method: "GET" })),
      expected: { unauth: [401], owner: [200], stranger: [200], admin: [403] },
    },
    {
      label: "PATCH /api/v1/universes/[id]/preferences",
      call: () =>
        preferencesRoute.PATCH(
          jsonRequest(`/api/v1/universes/${ids.universeId}/preferences`, {
            method: "PATCH",
            body: { favorite: true },
          }),
          paramsCtx({ id: ids.universeId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "POST /api/v1/universes/[id]/exports",
      call: () =>
        exportsRoute.POST(
          jsonRequest(`/api/v1/universes/${ids.universeId}/exports`, { body: {} }),
          paramsCtx({ id: ids.universeId }),
        ),
      // Read-only JSON export: owner, editor, and reviewer may export; stranger gets 404.
      expected: { unauth: [401], stranger: [404], reviewer: [200], editor: [200], owner: [200], admin: [403] },
    },
    {
      label: "PATCH /api/v1/stories/[id]",
      call: () =>
        storyRoute.PATCH(
          jsonRequest(`/api/v1/stories/${ids.storyId}`, {
            method: "PATCH",
            body: { title: "Updated", synopsis: "", revision: 999, language: "en", narrative: "", style: "" },
          }),
          paramsCtx({ id: ids.storyId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [409], owner: [409], admin: [403] },
    },
    {
      label: "PATCH /api/v1/shots/[id]",
      call: () =>
        shotRoute.PATCH(
          jsonRequest(`/api/v1/shots/${ids.shotId}`, {
            method: "PATCH",
            body: { title: "Shot", action: "Move", camera: "", durationMs: 1500, characterVersionId: null, revision: 999 },
          }),
          paramsCtx({ id: ids.shotId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [409], owner: [409], admin: [403] },
    },
    {
      label: "PATCH /api/v1/dialogue/[id]",
      call: () =>
        dialogueRoute.PATCH(
          jsonRequest(`/api/v1/dialogue/${ids.dialogueId}`, {
            method: "PATCH",
            body: {
              shotId: ids.shotId,
              speaker: "Elara",
              text: "Line",
              spokenLanguage: "en",
              voiceProfileCode: "default",
              voiceProfileVersion: 1,
              startMs: 0,
              endMs: 1000,
              revision: 999,
            },
          }),
          paramsCtx({ id: ids.dialogueId }),
        ),
      expected: { unauth: [401], stranger: [404], reviewer: [404], editor: [409], owner: [409], admin: [403] },
    },
  ];

  const adminCases = (): MatrixCase[] => [
    {
      label: "GET /api/v1/admin/overview",
      call: () => adminOverviewRoute.GET(),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/accounts",
      call: () => adminAccountsRoute.GET(jsonRequest("/api/v1/admin/accounts?q=matrix-owner@example.test", { method: "GET" })),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/models",
      call: () => adminModelsRoute.GET(),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/plans",
      call: () => adminPlansRoute.GET(),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/vouchers",
      call: () => adminVouchersRoute.GET(),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/templates",
      call: () => adminTemplatesRoute.GET(),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/tickets",
      call: () => adminTicketsRoute.GET(jsonRequest("/api/v1/admin/tickets", { method: "GET" })),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/portfolio",
      call: () => adminPortfolioRoute.GET(),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/audit-logs",
      call: () => adminAuditLogsRoute.GET(jsonRequest("/api/v1/admin/audit-logs", { method: "GET" })),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/support-chat",
      call: () => adminSupportChatRoute.GET(),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "GET /api/v1/admin/support-chat/logs",
      call: () => adminSupportChatLogsRoute.GET(jsonRequest("/api/v1/admin/support-chat/logs", { method: "GET" })),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
    {
      label: "POST /api/v1/admin/accounts/[id]/credits (valid payload)",
      call: () =>
        adminCreditsRoute.POST(
          jsonRequest(`/api/v1/admin/accounts/${roles.owner!.id}/credits`, {
            body: {
              credits: 10,
              reason: "Matrix authorization check",
              requestId: randomUUID(),
              confirm: true,
            },
          }),
          paramsCtx({ id: roles.owner!.id }),
        ),
      expected: { unauth: [401], owner: [403], stranger: [403], restrictedAdmin: [403], admin: [200] },
    },
  ];

  it("enforces owner, editor, reviewer, stranger, and unauthenticated matrix across universe & account routes", async () => {
    const failures: string[] = [];
    for (const item of universeCases()) {
      for (const [role, allowed] of Object.entries(item.expected) as Array<[RoleKey, number[]]>) {
        state.account = roles[role];
        const res = await item.call();
        await res.body?.cancel();
        if (!allowed.includes(res.status)) {
          failures.push(`${item.label} as ${role}: expected ${allowed.join("/")}, got ${res.status}`);
        }
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("BUG-041: rejects high-risk financial admin mutations with 403 ADMIN_REAUTH_REQUIRED without step-up cookie", async () => {
    state.adminReauth = false;
    state.account = roles.admin;
    try {
      const creditsRes = await adminCreditsRoute.POST(
        jsonRequest(`/api/v1/admin/accounts/${roles.owner!.id}/credits`, {
          body: { credits: 5, reason: "Missing reauth check", requestId: randomUUID(), confirm: true },
        }),
        paramsCtx({ id: roles.owner!.id }),
      );
      expect(creditsRes.status).toBe(403);
      const creditsBody = (await creditsRes.json()) as { error?: { code?: string } };
      expect(creditsBody.error?.code).toBe("ADMIN_REAUTH_REQUIRED");

      const plansRes = await adminPlansRoute.POST(
        jsonRequest("/api/v1/admin/plans", { body: {} }),
      );
      expect(plansRes.status).toBe(403);
      const plansBody = (await plansRes.json()) as { error?: { code?: string } };
      expect(plansBody.error?.code).toBe("ADMIN_REAUTH_REQUIRED");

      const vouchersRes = await adminVouchersRoute.POST(
        jsonRequest("/api/v1/admin/vouchers", { body: {} }),
      );
      expect(vouchersRes.status).toBe(403);
      const vouchersBody = (await vouchersRes.json()) as { error?: { code?: string } };
      expect(vouchersBody.error?.code).toBe("ADMIN_REAUTH_REQUIRED");
    } finally {
      state.adminReauth = true;
    }
  }, 60_000);

  it("enforces strict admin ACL and mustChangePassword gating across admin routes", async () => {
    const failures: string[] = [];
    for (const item of adminCases()) {
      for (const [role, allowed] of Object.entries(item.expected) as Array<[RoleKey, number[]]>) {
        state.account = roles[role];
        const res = await item.call();
        await res.body?.cancel();
        if (!allowed.includes(res.status)) {
          failures.push(`${item.label} as ${role}: expected ${allowed.join("/")}, got ${res.status}`);
        }
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("BUG-041: rejects high-risk financial admin mutations with 403 ADMIN_REAUTH_REQUIRED without step-up cookie", async () => {
    state.adminReauth = false;
    state.account = roles.admin;
    try {
      const creditsRes = await adminCreditsRoute.POST(
        jsonRequest(`/api/v1/admin/accounts/${roles.owner!.id}/credits`, {
          body: { credits: 5, reason: "Missing reauth check", requestId: randomUUID(), confirm: true },
        }),
        paramsCtx({ id: roles.owner!.id }),
      );
      expect(creditsRes.status).toBe(403);
      const creditsBody = (await creditsRes.json()) as { error?: { code?: string } };
      expect(creditsBody.error?.code).toBe("ADMIN_REAUTH_REQUIRED");

      const plansRes = await adminPlansRoute.POST(
        jsonRequest("/api/v1/admin/plans", { body: {} }),
      );
      expect(plansRes.status).toBe(403);
      const plansBody = (await plansRes.json()) as { error?: { code?: string } };
      expect(plansBody.error?.code).toBe("ADMIN_REAUTH_REQUIRED");

      const vouchersRes = await adminVouchersRoute.POST(
        jsonRequest("/api/v1/admin/vouchers", { body: {} }),
      );
      expect(vouchersRes.status).toBe(403);
      const vouchersBody = (await vouchersRes.json()) as { error?: { code?: string } };
      expect(vouchersBody.error?.code).toBe("ADMIN_REAUTH_REQUIRED");
    } finally {
      state.adminReauth = true;
    }
  }, 30_000);

  it("does not leak owner's universe, tickets, or assets in stranger list endpoints", async () => {
    state.account = roles.stranger;
    const universesRes = await universesRoute.GET(jsonRequest("/api/v1/universes", { method: "GET" }));
    const universesJson = (await universesRes.json()) as { data: Array<{ id: string }> };
    expect(universesJson.data.map((u) => u.id)).not.toContain(ids.universeId);

    const ticketsRes = await ticketsRoute.GET(jsonRequest("/api/v1/tickets", { method: "GET" }));
    const ticketsJson = (await ticketsRes.json()) as { data: { items?: Array<{ id: string }> } | Array<{ id: string }> };
    const ticketList = Array.isArray(ticketsJson.data) ? ticketsJson.data : (ticketsJson.data.items ?? []);
    expect(ticketList.map((t) => t.id)).not.toContain(ids.ticketId);

    const genJobsRes = await genJobsRoute.GET(jsonRequest("/api/v1/generation/jobs", { method: "GET" }));
    const genJobsJson = (await genJobsRes.json()) as { data: Array<{ id: string }> };
    expect(genJobsJson.data.map((j) => j.id)).not.toContain(ids.genJobId);

    const renderJobsRes = await renderJobsRoute.GET(jsonRequest("/api/v1/render/jobs", { method: "GET" }));
    const renderJobsJson = (await renderJobsRes.json()) as { data: Array<{ id: string }> };
    expect(renderJobsJson.data.map((j) => j.id)).not.toContain(ids.renderJobId);

    const storiesRes = await storiesRoute.GET(
      jsonRequest(`/api/v1/universes/${ids.universeId}/stories`, { method: "GET" }),
      paramsCtx({ id: ids.universeId }),
    );
    expect(storiesRes.status).toBe(200);
    const storiesJson = (await storiesRes.json()) as { data: Array<{ id: string }> };
    expect(storiesJson.data).toEqual([]);
  });

  it("B-10: blocks restrictedAdmin (mustChangePassword) from reading private user avatars via GET /api/v1/users/[id]/avatar", async () => {
    const { uploadUserAvatar } = await import("@/modules/asset/avatar");
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 20, g: 80, b: 50, alpha: 1 } } })
      .png()
      .toBuffer();
    const form = new FormData();
    form.set("file", new File([new Uint8Array(png)], "avatar.png", { type: "image/png" }));
    await uploadUserAvatar(setup.db, roles.owner!.id, new Request("http://127.0.0.1:3107/api/v1/me/avatar", { method: "POST", body: form }));

    // Owner and unrestricted admin can read private avatar
    state.account = roles.owner;
    const ownerRes = await userAvatarRoute.GET(
      jsonRequest(`/api/v1/users/${roles.owner!.id}/avatar`, { method: "GET" }),
      paramsCtx({ id: roles.owner!.id }),
    );
    expect(ownerRes.status).toBe(200);
    await ownerRes.body?.cancel();

    state.account = roles.admin;
    const adminRes = await userAvatarRoute.GET(
      jsonRequest(`/api/v1/users/${roles.owner!.id}/avatar`, { method: "GET" }),
      paramsCtx({ id: roles.owner!.id }),
    );
    expect(adminRes.status).toBe(200);
    await adminRes.body?.cancel();

    // Restricted admin (mustChangePassword: true), stranger, and unauthenticated must get 404
    for (const deniedRole of ["restrictedAdmin", "stranger", "unauth"] as const) {
      state.account = roles[deniedRole];
      const res = await userAvatarRoute.GET(
        jsonRequest(`/api/v1/users/${roles.owner!.id}/avatar`, { method: "GET" }),
        paramsCtx({ id: roles.owner!.id }),
      );
      expect(res.status, `avatar as ${deniedRole}`).toBe(404);
      await res.body?.cancel();
    }
  });

  // T-3: Exhaustive completeness matrix covering 100% of exported /api/v1 handlers via real lib/auth/session.ts.
  type ExportedHandlerEntry = { key: string; method: HttpMethod; abs: string; rel: string; isAdmin: boolean };
  const routeFiles = discoverApiV1RouteFiles();
  const discoveredEntries: ExportedHandlerEntry[] = [];

  for (const { abs, rel } of routeFiles) {
    const src = readFileSync(abs, "utf8");
    for (const method of HTTP_METHODS) {
      if (new RegExp(`export\\s+(?:async\\s+)?(?:function|const)\\s+${method}\\b`).test(src)) {
        discoveredEntries.push({
          key: `${method} ${rel}`,
          method,
          abs,
          rel,
          isAdmin: rel.includes("/admin/"),
        });
      }
    }
  }

  it("T-3: covers 100% of exported /api/v1 route handlers with zero stale allowlist entries", () => {
    const discoveredKeys = new Set(discoveredEntries.map((e) => e.key));
    const stale = Object.keys(PUBLIC_OR_ALTERNATE_AUTH_ROUTES).filter((k) => !discoveredKeys.has(k));
    expect(stale).toEqual([]);
    expect(discoveredEntries.length).toBeGreaterThanOrEqual(180);
  });

  it.each(
    discoveredEntries.filter((e) => !(e.key in PUBLIC_OR_ALTERNATE_AUTH_ROUTES)),
  )("T-3 matrix: $key enforces unauth/restrictedAdmin/role/cross-tenant gates", async ({ method, abs, rel, isAdmin }) => {
    const mod = (await import(abs)) as Partial<Record<HttpMethod, (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response> | Response>>;
    const handler = mod[method]!;
    const isMutation = MUTATION_METHODS.has(method);

    const makeOverrides = (): Record<string, string> => {
      if (rel.startsWith("app/api/v1/universes/[id]")) return { id: ids.universeId };
      if (rel.startsWith("app/api/v1/stories/[id]")) return { id: ids.storyId };
      if (rel.startsWith("app/api/v1/scenes/[id]")) return { id: ids.sceneId };
      if (rel.startsWith("app/api/v1/shots/[id]")) return { id: ids.shotId };
      if (rel.startsWith("app/api/v1/dialogue/[id]")) return { id: ids.dialogueId };
      if (rel.startsWith("app/api/v1/characters/[id]")) return { id: ids.characterId };
      if (rel.startsWith("app/api/v1/character-versions/[id]")) return { id: ids.characterVersionId };
      if (rel.startsWith("app/api/v1/locations/[id]")) return { id: ids.locationId };
      if (rel.startsWith("app/api/v1/location-versions/[id]")) return { id: ids.locationVersionId };
      if (rel.startsWith("app/api/v1/assets/[id]")) return { id: ids.assetId };
      if (rel.startsWith("app/api/v1/asset-versions/[id]")) return { id: ids.assetId };
      if (rel.startsWith("app/api/v1/world-records/[id]")) return { id: ids.worldRecordId };
      if (rel.startsWith("app/api/v1/generation/jobs/[id]")) return { id: ids.genJobId };
      if (rel.startsWith("app/api/v1/render/jobs/[id]")) return { id: ids.renderJobId };
      if (rel.startsWith("app/api/v1/tickets/[ticketId]")) return { ticketId: ids.ticketId };
      if (rel.startsWith("app/api/v1/admin/tickets/[ticketId]")) return { ticketId: ids.ticketId };
      return {};
    };

    const callAs = async (role: RoleKey) => {
      state.account = roles[role];
      const params = buildRouteParams(rel, makeOverrides());
      const req = jsonRequest(buildRouteUrlPath(rel, params), {
        method,
        body: isMutation ? {} : undefined,
        headers: isMutation ? { "Idempotency-Key": `matrix-${randomUUID()}` } : {},
      });
      const response = await handler(req, { params: Promise.resolve(params) });
      await response.body?.cancel();
      return response;
    };

    // 1. Unauthenticated -> 401
    expect((await callAs("unauth")).status, `${method} ${rel} unauth`).toBe(401);

    // 2. mustChangePassword -> 403 (except /me/password which must remain reachable to rotate password)
    const restrictedRes = await callAs("restrictedAdmin");
    if (rel === "app/api/v1/me/password/route.ts") {
      expect([400, 422]).toContain(restrictedRes.status);
    } else {
      expect(restrictedRes.status, `${method} ${rel} restrictedAdmin`).toBe(403);
    }

    // 3. Role separation: regular user cannot hit admin routes; admin cannot hit user routes
    if (isAdmin) {
      expect((await callAs("owner")).status, `${method} ${rel} owner on admin`).toBe(403);
      expect((await callAs("stranger")).status, `${method} ${rel} stranger on admin`).toBe(403);
    } else if (rel === "app/api/v1/me/password/route.ts") {
      // Both regular users and admins can rotate their own password.
      expect([400, 422]).toContain((await callAs("admin")).status);
    } else {
      expect((await callAs("admin")).status, `${method} ${rel} admin on user`).toBe(403);
    }

    // 4. Stranger on scoped resource mutations / details must never succeed with 2xx
    const isScopedResource =
      rel.includes("[id]")
      || rel.includes("[ticketId]")
      || rel.includes("[memberId]")
      || rel.includes("[invitationId]")
      || rel.includes("[historyId]")
      || rel.includes("[checkpointId]")
      || rel.includes("[connectionId]")
      || rel.includes("[relationshipId]");
    if (!isAdmin && isScopedResource && isMutation) {
      const strangerRes = await callAs("stranger");
      expect([400, 403, 404, 422]).toContain(strangerRes.status);
    }

    // 5. Reviewer must be read-only on universe/content mutations
    const isUniverseContentMutation =
      !isAdmin
      && isMutation
      && (
        rel.startsWith("app/api/v1/universes/[id]/")
        || rel.startsWith("app/api/v1/stories/[id]/")
        || rel.startsWith("app/api/v1/scenes/[id]/")
        || rel.startsWith("app/api/v1/shots/[id]/")
        || rel.startsWith("app/api/v1/dialogue/[id]/")
        || rel.startsWith("app/api/v1/characters/[id]/")
        || rel.startsWith("app/api/v1/character-versions/[id]/")
        || rel.startsWith("app/api/v1/locations/[id]/")
        || rel.startsWith("app/api/v1/location-versions/[id]/")
        || rel.startsWith("app/api/v1/assets/[id]/")
        || rel.startsWith("app/api/v1/asset-versions/[id]/")
        || rel.startsWith("app/api/v1/world-records/[id]/")
      )
      && rel !== "app/api/v1/universes/[id]/preferences/route.ts"
      && rel !== "app/api/v1/universes/[id]/exports/route.ts"
      && rel !== "app/api/v1/shots/[id]/visual-consistency/route.ts";
    if (isUniverseContentMutation) {
      const revRes = await callAs("reviewer");
      expect([400, 403, 404, 422]).toContain(revRes.status);
    }
  });
});
