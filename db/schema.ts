import { sql } from "drizzle-orm";
import {
  check, index, integer, jsonb, pgEnum, pgTable, text, timestamp,
  uniqueIndex, uuid, varchar, boolean, bigint,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { planCodes, type PlanLimits } from "@/modules/plans/catalog";

const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time("created_at").notNull().defaultNow();
const updatedAt = () => time("updated_at").notNull().defaultNow();

export const userRoles = pgEnum("user_role", ["user", "admin"]);
export const locales = pgEnum("interface_locale", ["en", "id"]);
export const planCode = pgEnum("plan_code", planCodes);
export const assetType = pgEnum("asset_type", ["image", "audio", "video"]);

export const user = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  locale: locales("locale").notNull().default("en"),
  role: userRoles("role").notNull().default("user"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  expiresAt: time("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, (table) => [index("sessions_user_idx").on(table.userId)]);

export const account = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: time("access_token_expires_at"),
  refreshTokenExpiresAt: time("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("accounts_user_idx").on(table.userId),
  uniqueIndex("accounts_provider_idx").on(table.providerId, table.accountId),
]);

export const verification = pgTable("verifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: time("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("verifications_identifier_idx").on(table.identifier)]);

export const rateLimit = pgTable("rate_limits", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
}, (table) => [index("rate_limits_last_request_idx").on(table.lastRequest)]);

export const plans = pgTable("plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: planCode("code").notNull(),
  version: integer("version").notNull(),
  priceCents: integer("price_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  active: boolean("active").notNull().default(true),
  limits: jsonb("limits").$type<PlanLimits>().notNull(),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("plans_version_idx").on(table.code, table.version),
  uniqueIndex("plans_active_idx").on(table.code).where(sql`${table.active}`),
  check("plans_price_check", sql`${table.priceCents} >= 0 AND ${table.version} > 0`),
]);

export const creditGrants = pgTable("credit_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  source: varchar("source", { length: 24 }).notNull(),
  sourceEvent: text("source_event").notNull().unique(),
  mode: varchar("mode", { length: 16 }).notNull().default("legacy"),
  providerPaymentId: varchar("provider_payment_id", { length: 80 }),
  totalCredits: integer("total_credits").notNull(),
  expiresAt: time("expires_at"),
  createdAt: createdAt(),
}, (table) => [
  index("credit_grants_owner_idx").on(table.ownerUserId),
  check("credit_grants_positive", sql`${table.totalCredits} > 0`),
  check("credit_grants_mode_check", sql`${table.mode} IN ('legacy', 'mock', 'test', 'live')`),
  uniqueIndex("credit_grants_provider_payment_idx").on(table.mode, table.providerPaymentId)
    .where(sql`${table.providerPaymentId} IS NOT NULL`),
]);

export const universes = pgTable("universes", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description").notNull().default(""),
  genre: varchar("genre", { length: 80 }).notNull().default(""),
  projectLanguage: varchar("project_language", { length: 35 }).notNull(),
  revision: integer("revision").notNull().default(1),
  archivedAt: time("archived_at"),
  deletedAt: time("deleted_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("universes_owner_created_idx").on(table.ownerUserId, table.createdAt, table.id)]);

export const characters = pgTable("characters", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  name: varchar("name", { length: 120 }).notNull(),
  createdAt: createdAt(),
}, (table) => [index("characters_universe_idx").on(table.universeId)]);

export const characterVersions = pgTable("character_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  characterId: uuid("character_id").notNull().references(() => characters.id),
  version: integer("version_no").notNull(),
  identity: text("identity").notNull(),
  appearance: text("appearance").notNull().default(""),
  imageId: uuid("image_id").references(() => storedImages.id),
  approvedAt: time("approved_at"),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("character_versions_number_idx").on(table.characterId, table.version)]);

export const locations = pgTable("locations", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  name: varchar("name", { length: 120 }).notNull(),
  createdAt: createdAt(),
}, (table) => [index("locations_universe_idx").on(table.universeId)]);

export const locationVersions = pgTable("location_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  version: integer("version_no").notNull(),
  description: text("description").notNull(),
  imageId: uuid("image_id").references(() => storedImages.id),
  approvedAt: time("approved_at"),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("location_versions_number_idx").on(table.locationId, table.version)]);

export const stories = pgTable("stories", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  title: varchar("title", { length: 120 }).notNull(),
  synopsis: text("synopsis").notNull().default(""),
  language: varchar("language", { length: 35 }).notNull(),
  revision: integer("revision").notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("stories_universe_idx").on(table.universeId)]);

export const scenes = pgTable("scenes", {
  id: uuid("id").primaryKey().defaultRandom(),
  storyId: uuid("story_id").notNull().references(() => stories.id),
  position: integer("position").notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  summary: text("summary").notNull().default(""),
  locationVersionId: uuid("location_version_id").references(() => locationVersions.id),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("scenes_order_idx").on(table.storyId, table.position)]);

export const shots = pgTable("shots", {
  id: uuid("id").primaryKey().defaultRandom(),
  sceneId: uuid("scene_id").notNull().references(() => scenes.id),
  position: integer("position").notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  action: text("action").notNull(),
  camera: varchar("camera", { length: 160 }).notNull().default(""),
  durationMs: integer("duration_ms").notNull(),
  characterVersionId: uuid("character_version_id").references(() => characterVersions.id),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("shots_order_idx").on(table.sceneId, table.position),
  check("shots_duration_check", sql`${table.durationMs} > 0`),
]);

export const storedImages = pgTable("stored_images", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  generationJobId: uuid("generation_job_id").unique().references((): AnyPgColumn => generationJobs.id),
  assetType: assetType("asset_type").notNull().default("image"),
  renderSource: varchar("render_source", { length: 16 }).notNull().default("upload"),
  originalName: varchar("original_name", { length: 180 }),
  mime: varchar("mime", { length: 40 }),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  sha256: varchar("sha256", { length: 64 }),
  width: integer("width"),
  height: integer("height"),
  durationMs: integer("duration_ms"),
  readyAt: time("ready_at"),
  approvedAt: time("approved_at"),
  createdAt: createdAt(),
}, (table) => [
  index("stored_images_owner_idx").on(table.ownerUserId),
  index("stored_images_universe_idx").on(table.universeId, table.createdAt),
  check("stored_images_size_check", sql`${table.bytes} > 0`),
  check("stored_images_ready_check", sql`
    (${table.readyAt} IS NULL AND ${table.approvedAt} IS NULL) OR
    (${table.readyAt} IS NOT NULL AND ${table.originalName} IS NOT NULL AND
      ${table.mime} IS NOT NULL AND ${table.sha256} IS NOT NULL AND
      ((${table.assetType} = 'image' AND ${table.width} IS NOT NULL AND ${table.height} IS NOT NULL AND ${table.durationMs} IS NULL) OR
       (${table.assetType} = 'audio' AND ${table.width} IS NULL AND ${table.height} IS NULL AND ${table.durationMs} IS NOT NULL AND ${table.durationMs} > 0) OR
       (${table.assetType} = 'video' AND ${table.width} IS NOT NULL AND ${table.height} IS NOT NULL AND ${table.width} > 0 AND ${table.height} > 0 AND ${table.durationMs} IS NOT NULL AND ${table.durationMs} > 0))
  `),
]);

export const renderJobs = pgTable("render_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  outputAssetId: uuid("output_asset_id").notNull().unique().references(() => storedImages.id),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("QUEUED"),
  manifest: jsonb("manifest").$type<RenderManifest>().notNull(),
  errorCode: varchar("error_code", { length: 48 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("render_jobs_owner_key").on(table.ownerUserId, table.idempotencyKey),
  index("render_jobs_owner_created_idx").on(table.ownerUserId, table.createdAt),
  check("render_jobs_status_check", sql`${table.status} IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED')`),
]);

export type RenderManifest = {
  schemaVersion: 1;
  width: number;
  height: number;
  durationMs: number;
  clips: Array<{ assetId: string; trimStartMs: number; trimEndMs: number }>;
  audio: Array<{ assetId: string; startMs: number; endMs: number; gain: number }>;
  subtitles: Array<{ startMs: number; endMs: number; text: string }>;
};

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  action: varchar("action", { length: 80 }).notNull(),
  entityId: uuid("entity_id").notNull(),
  createdAt: createdAt(),
});

export const generationStatus = pgEnum("generation_status", [
  "QUEUED", "PROCESSING", "SAVING", "COMPLETED", "FAILED", "CANCELLED", "RECONCILIATION",
]);

export const generationQuotes = pgTable("generation_quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  modelCode: varchar("model_code", { length: 40 }).notNull(),
  modelVersion: integer("model_version").notNull(),
  kind: varchar("kind", { length: 16 }).notNull().default("image"),
  providerMode: varchar("provider_mode", { length: 16 }).notNull().default("mock"),
  providerConsentVersion: varchar("provider_consent_version", { length: 48 }),
  parameters: jsonb("parameters").$type<{ prompt?: string; text?: string; language?: "en" | "id" }>().notNull().default({}),
  prompt: text("prompt").notNull(),
  referenceId: uuid("reference_id").references((): AnyPgColumn => storedImages.id),
  credits: integer("credits").notNull(),
  estimatedStorageBytes: integer("estimated_storage_bytes").notNull(),
  expiresAt: time("expires_at").notNull(),
  createdAt: createdAt(),
}, (table) => [
  index("generation_quotes_owner_created_idx").on(table.ownerUserId, table.createdAt),
  check("generation_quotes_positive", sql`${table.credits} > 0 AND ${table.estimatedStorageBytes} > 0`),
]);

export const generationJobs = pgTable("generation_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  quoteId: uuid("quote_id").notNull().unique().references(() => generationQuotes.id),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  status: generationStatus("status").notNull().default("QUEUED"),
  attempts: integer("attempts").notNull().default(0),
  attemptToken: uuid("attempt_token"),
  leaseUntil: time("lease_until"),
  cancelRequestedAt: time("cancel_requested_at"),
  providerState: varchar("provider_state", { length: 24 }).notNull().default("NOT_SUBMITTED"),
  providerEndpoint: varchar("provider_endpoint", { length: 120 }),
  providerRequestId: varchar("provider_request_id", { length: 120 }),
  errorCode: varchar("error_code", { length: 48 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("generation_jobs_owner_key").on(table.ownerUserId, table.idempotencyKey),
  index("generation_jobs_owner_created_idx").on(table.ownerUserId, table.createdAt, table.id),
  index("generation_jobs_lease_idx").on(table.status, table.leaseUntil),
]);

export const generationOutbox = pgTable("generation_outbox", {
  jobId: uuid("job_id").primaryKey().references(() => generationJobs.id),
  publishedAt: time("published_at"),
  notBefore: time("not_before").notNull().defaultNow(),
  createdAt: createdAt(),
}, (table) => [index("generation_outbox_pending_idx").on(table.createdAt).where(sql`${table.publishedAt} IS NULL`)]);

export const creditReservations = pgTable("credit_reservations", {
  jobId: uuid("job_id").primaryKey().references(() => generationJobs.id),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  total: integer("total").notNull(),
  state: varchar("state", { length: 16 }).notNull().default("RESERVED"),
  settledAt: time("settled_at"),
  createdAt: createdAt(),
}, (table) => [
  check("credit_reservations_positive", sql`${table.total} > 0`),
  check("credit_reservations_state", sql`${table.state} IN ('RESERVED', 'COMMITTED', 'RELEASED')`),
]);

export const creditAllocations = pgTable("credit_allocations", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: uuid("job_id").notNull().references(() => creditReservations.jobId),
  grantId: uuid("grant_id").notNull().references(() => creditGrants.id),
  amount: integer("amount").notNull(),
}, (table) => [
  uniqueIndex("credit_allocations_job_grant").on(table.jobId, table.grantId),
  check("credit_allocations_positive", sql`${table.amount} > 0`),
]);

export const creditLedger = pgTable("credit_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  grantId: uuid("grant_id").notNull().references(() => creditGrants.id),
  jobId: uuid("job_id").references(() => generationJobs.id),
  eventKey: text("event_key").notNull().unique(),
  type: varchar("type", { length: 16 }).notNull(),
  availableDelta: integer("available_delta").notNull(),
  reservedDelta: integer("reserved_delta").notNull(),
  createdAt: createdAt(),
}, (table) => [
  index("credit_ledger_owner_created_idx").on(table.ownerUserId, table.createdAt, table.id),
  index("credit_ledger_grant_idx").on(table.grantId),
  check("credit_ledger_type", sql`${table.type} IN ('GRANT', 'RESERVE', 'COMMIT', 'RELEASE', 'EXPIRE', 'ADJUSTMENT')`),
]);

export const mockSubscriptions = pgTable("mock_subscriptions", {
  ownerUserId: uuid("owner_user_id").primaryKey().references(() => user.id),
  planId: uuid("plan_id").notNull().references(() => plans.id),
  periodStart: time("period_start").notNull(),
  periodEnd: time("period_end").notNull(),
  scheduledPlanId: uuid("scheduled_plan_id").references(() => plans.id),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  paymentMode: varchar("payment_mode", { length: 16 }).notNull().default("mock"),
  providerSubscriptionId: varchar("provider_subscription_id", { length: 80 }),
  endedAt: time("ended_at"),
  updatedAt: updatedAt(),
}, (table) => [
  check("mock_subscriptions_period_check", sql`${table.periodEnd} > ${table.periodStart}`),
]);

export const checkoutIntents = pgTable("checkout_intents", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  key: varchar("idempotency_key", { length: 128 }).notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  code: varchar("code", { length: 16 }).notNull(),
  planId: uuid("plan_id").references(() => plans.id),
  priceCents: integer("price_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  credits: integer("credits").notNull(),
  status: varchar("status", { length: 16 }).notNull().default("PENDING"),
  grantId: uuid("grant_id").references(() => creditGrants.id),
  paymentMode: varchar("payment_mode", { length: 16 }).notNull().default("mock"),
  providerSessionId: varchar("provider_session_id", { length: 80 }),
  providerPaymentId: varchar("provider_payment_id", { length: 80 }),
  checkoutUrl: text("checkout_url"),
  expiresAt: time("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("checkout_intents_owner_key").on(table.ownerUserId, table.key),
  index("checkout_intents_owner_created").on(table.ownerUserId, table.createdAt),
  uniqueIndex("checkout_intents_provider_session_idx").on(table.providerSessionId).where(sql`${table.providerSessionId} IS NOT NULL`),
  uniqueIndex("checkout_intents_provider_payment_idx").on(table.providerPaymentId).where(sql`${table.providerPaymentId} IS NOT NULL`),
  check("checkout_intents_status", sql`${table.status} IN ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED')`),
  check("checkout_intents_amounts", sql`${table.priceCents} > 0 AND ${table.credits} > 0`),
]);

export const paymentWebhookEvents = pgTable("payment_webhook_events", {
  eventId: varchar("event_id", { length: 128 }).primaryKey(),
  paymentMode: varchar("payment_mode", { length: 16 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  receivedAt: createdAt(),
});

export const mockPaymentEvents = pgTable("mock_payment_events", {
  key: text("event_key").primaryKey(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  intentId: uuid("intent_id").references(() => checkoutIntents.id),
  type: varchar("type", { length: 24 }).notNull(),
  createdAt: createdAt(),
});

export const billingReviews = pgTable("billing_reviews", {
  ownerUserId: uuid("owner_user_id").primaryKey().references(() => user.id),
  intentId: uuid("intent_id").notNull().references(() => checkoutIntents.id),
  createdAt: createdAt(),
});
