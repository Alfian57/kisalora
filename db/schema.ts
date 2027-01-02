import { sql } from "drizzle-orm";
import {
  check, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp,
  uniqueIndex, uuid, varchar, boolean, bigint,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { planCodes, type PlanLimits } from "@/modules/plans/catalog";
import type { CharacterProfile, ContinuityWarning, LocationDetails, ShotProduction } from "@/modules/story/production";
import type { CharacterPersona } from "@/modules/story/persona";
import {
  relationshipDirections,
  type RelationshipStoryLink,
} from "@/modules/story/relationship-contracts";
import {
  locationConnectionDirections,
  type PlaceProfile, type PlaceStoryLink,
} from "@/modules/world/place-contracts";
import type { WorldProfile } from "@/modules/world/world-profile";
import type { Composition, TimeRange } from "@/modules/timeline/composition";
import type { UniverseCreativeConfig } from "@/modules/universe/creative-config";
import type { StudioMode } from "@/modules/universe/preferences";
import {
  templateOrigins,
  templateScopes,
  type ProjectTemplateSnapshot, type TemplateStats,
} from "@/modules/universe/template-contracts";

import type {
  ActiveAiProvider,
  AudioAssetCategory,
  ModelCapabilities,
  ModelKind,
  ModelProvider,
  ModelTier,
} from "@/modules/generation/model-registry";
import type { CameraAngleMode, CameraAnglePreset } from "@/modules/story/camera-angles";
import type { UserTourState } from "@/modules/universe/tours";
import type { McpScope } from "@/modules/mcp/types";
import type {
  RefundAlternativeAction,
  RefundEligibilitySnapshot,
  RefundEligibilityTier,
  RefundNetworkReferenceType,
  RefundReasonCategory,
  RefundRequestStatus,
  RefundRetentionEventType,
} from "@/modules/billing/refund-contracts";

export type ContextSourceRef = {
  kind: "style" | "character" | "location" | "world" | "story" | "scene" | "shot" | "prop" | "reference";
  id: string;
  title: string;
  reason?: string;
};

const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time("created_at").notNull().defaultNow();
const updatedAt = () => time("updated_at").notNull().defaultNow();

export const userRoles = pgEnum("user_role", ["user", "admin"]);
export const locales = pgEnum("interface_locale", ["en", "id"]);
export const planCode = pgEnum("plan_code", planCodes);
export const assetType = pgEnum("asset_type", ["image", "audio", "video"]);

export const onboardingGoals = ["story", "short_video", "characters", "ads_trailer", "music_audio"] as const;
export type OnboardingGoal = (typeof onboardingGoals)[number];

export const user = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  locale: locales("locale").notNull().default("en"),
  role: userRoles("role").notNull().default("user"),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  tourState: jsonb("tour_state").$type<UserTourState>().notNull().default({}),
  sampleProjectSeededAt: time("sample_project_seeded_at"),
  onboardingCompletedAt: time("onboarding_completed_at"),
  onboardingGoal: varchar("onboarding_goal", { length: 32 }).$type<OnboardingGoal>(),
  deletedAt: time("deleted_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  check("users_onboarding_goal_check", sql`${table.onboardingGoal} IS NULL OR ${table.onboardingGoal} IN ('story', 'short_video', 'characters', 'ads_trailer', 'music_audio')`),
]);

export const accountBans = pgTable("account_bans", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  bannedBy: uuid("banned_by").references(() => user.id, { onDelete: "set null" }),
  reason: varchar("reason", { length: 500 }).notNull(),
  createdAt: createdAt(),
  expiresAt: time("expires_at"),
  liftedAt: time("lifted_at"),
  liftedBy: uuid("lifted_by").references(() => user.id, { onDelete: "set null" }),
  liftReason: varchar("lift_reason", { length: 500 }),
}, (table) => [
  uniqueIndex("account_bans_current_idx").on(table.userId).where(sql`${table.liftedAt} IS NULL`),
  index("account_bans_user_created_idx").on(table.userId, table.createdAt),
  check("account_bans_expiry_check", sql`${table.expiresAt} IS NULL OR ${table.expiresAt} > ${table.createdAt}`),
  check("account_bans_lift_check", sql`${table.liftedAt} IS NOT NULL OR (${table.liftedBy} IS NULL AND ${table.liftReason} IS NULL)`),
]);

export const banAppealStatuses = ["pending", "accepted", "rejected", "closed"] as const;
export type BanAppealStatus = (typeof banAppealStatuses)[number];

export const accountBanAppeals = pgTable("account_ban_appeals", {
  id: uuid("id").primaryKey().defaultRandom(),
  banId: uuid("ban_id").notNull().unique().references(() => accountBans.id, { onDelete: "cascade" }),
  message: varchar("message", { length: 2000 }).notNull(),
  status: varchar("status", { length: 16 }).$type<BanAppealStatus>().notNull().default("pending"),
  createdAt: createdAt(),
  reviewedAt: time("reviewed_at"),
  reviewedBy: uuid("reviewed_by").references(() => user.id, { onDelete: "set null" }),
  decisionNote: varchar("decision_note", { length: 500 }),
}, (table) => [
  index("account_ban_appeals_status_created_idx").on(table.status, table.createdAt),
  check("account_ban_appeals_status_check", sql`${table.status} IN ('pending', 'accepted', 'rejected', 'closed')`),
  check("account_ban_appeals_review_check", sql`(${table.status} = 'pending' AND ${table.reviewedAt} IS NULL AND ${table.reviewedBy} IS NULL AND ${table.decisionNote} IS NULL) OR (${table.status} <> 'pending' AND ${table.reviewedAt} IS NOT NULL)`),
]);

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
  annualPriceCents: integer("annual_price_cents").notNull().default(0),
  currency: varchar("currency", { length: 3 }).notNull(),
  active: boolean("active").notNull().default(true),
  limits: jsonb("limits").$type<PlanLimits>().notNull(),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("plans_version_idx").on(table.code, table.version),
  uniqueIndex("plans_active_idx").on(table.code).where(sql`${table.active}`),
  check("plans_price_check", sql`${table.priceCents} >= 0 AND ${table.annualPriceCents} >= 0 AND ${table.version} > 0`),
]);

export const billingIntervals = ["month", "year"] as const;
export type BillingInterval = (typeof billingIntervals)[number];

export const planProductMappings = pgTable("plan_product_mappings", {
  planId: uuid("plan_id").notNull().references(() => plans.id, { onDelete: "cascade" }),
  paymentMode: varchar("payment_mode", { length: 8 }).notNull(),
  billingInterval: varchar("billing_interval", { length: 10 }).$type<BillingInterval>().notNull().default("month"),
  productId: varchar("product_id", { length: 80 }).notNull(),
  verifiedPriceCents: integer("verified_price_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  validatedAt: time("validated_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.planId, table.paymentMode, table.billingInterval], name: "plan_product_mappings_pk" }),
  uniqueIndex("plan_product_mappings_mode_product").on(table.paymentMode, table.productId),
  check("plan_product_mappings_mode_check", sql`${table.paymentMode} IN ('test', 'live')`),
  check("plan_product_mappings_interval_check", sql`${table.billingInterval} IN ('month', 'year')`),
  check("plan_product_mappings_price_check", sql`${table.verifiedPriceCents} > 0 AND ${table.currency} = 'USD'`),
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
  revokedAt: time("revoked_at"),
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
  organizationId: uuid("organization_id").references((): AnyPgColumn => organizations.id, { onDelete: "set null" }),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description").notNull().default(""),
  genre: varchar("genre", { length: 80 }).notNull().default(""),
  projectLanguage: varchar("project_language", { length: 35 }).notNull(),
  creativeConfig: jsonb("creative_config").$type<UniverseCreativeConfig>().notNull().default({}),
  coverAssetId: uuid("cover_asset_id").references((): AnyPgColumn => storedImages.id, { onDelete: "set null" }),
  sourceTemplateOrigin: varchar("source_template_origin", { length: 24, enum: templateOrigins }).notNull().default("original"),
  sourceTemplateId: uuid("source_template_id").references((): AnyPgColumn => projectTemplates.id, { onDelete: "set null" }),
  revision: integer("revision").notNull().default(1),
  archivedAt: time("archived_at"),
  deletedAt: time("deleted_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("universes_owner_created_idx").on(table.ownerUserId, table.createdAt, table.id),
  index("universes_organization_idx").on(table.organizationId),
  check("universes_source_template_origin_check", sql`${table.sourceTemplateOrigin} IN ('original', 'verdant', 'global_template', 'community_template')`),
]);

export const universeMemberRole = pgEnum("universe_member_role", ["editor", "reviewer"]);

export const universeMembers = pgTable("universe_members", {
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  role: universeMemberRole("role").notNull(),
  invitedBy: uuid("invited_by").notNull().references(() => user.id),
  joinedAt: time("joined_at").notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.universeId, table.userId], name: "universe_members_pk" }),
  index("universe_members_user_idx").on(table.userId, table.universeId),
]);

export const universeInvitations = pgTable("universe_invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 320 }).notNull(),
  role: universeMemberRole("role").notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  invitedBy: uuid("invited_by").notNull().references(() => user.id),
  expiresAt: time("expires_at").notNull(),
  acceptedAt: time("accepted_at"),
  revokedAt: time("revoked_at"),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("universe_invitations_active_email").on(table.universeId, table.email)
    .where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
  index("universe_invitations_project_idx").on(table.universeId, table.createdAt),
  check("universe_invitations_expiry_check", sql`${table.expiresAt} > ${table.createdAt}`),
]);

export const creatorProfiles = pgTable("creator_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id, { onDelete: "cascade" }).unique(),
  slug: varchar("slug", { length: 48 }).notNull().unique(),
  displayName: varchar("display_name", { length: 80 }).notNull(),
  bio: varchar("bio", { length: 500 }).notNull().default(""),
  isPublic: boolean("is_public").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [check("creator_profiles_slug_check", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`)]);

export const portfolioEntries = pgTable("portfolio_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => creatorProfiles.id, { onDelete: "cascade" }),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }).unique(),
  slug: varchar("slug", { length: 64 }).notNull(),
  title: varchar("title", { length: 100 }).notNull(),
  preview: varchar("preview", { length: 2400 }).notNull(),
  coverAssetId: uuid("cover_asset_id").references((): AnyPgColumn => storedImages.id, { onDelete: "set null" }),
  showcaseVideoAssetId: uuid("showcase_video_asset_id").references((): AnyPgColumn => storedImages.id, { onDelete: "set null" }),
  galleryAssetIds: jsonb("gallery_asset_ids").$type<string[]>().notNull().default([]),
  category: varchar("category", { length: 48 }).notNull().default("story"),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  featured: boolean("featured").notNull().default(false),
  viewCount: integer("view_count").notNull().default(0),
  published: boolean("published").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("portfolio_entries_profile_slug").on(table.profileId, table.slug),
  index("portfolio_entries_public_idx").on(table.profileId, table.published, table.createdAt),
  check("portfolio_entries_view_count_check", sql`${table.viewCount} >= 0`),
]);

export const portfolioComments = pgTable("portfolio_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => creatorProfiles.id, { onDelete: "cascade" }),
  authorUserId: uuid("author_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  body: varchar("body", { length: 1000 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  createdAt: createdAt(),
  reviewedAt: time("reviewed_at"),
}, (table) => [
  index("portfolio_comments_review_idx").on(table.status, table.createdAt),
  check("portfolio_comments_status_check", sql`${table.status} IN ('pending', 'approved', 'rejected')`),
  check("portfolio_comments_body_check", sql`length(trim(${table.body})) > 0`),
]);

export const portfolioReports = pgTable("portfolio_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => creatorProfiles.id, { onDelete: "cascade" }),
  reporterUserId: uuid("reporter_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 24 }).notNull(),
  details: varchar("details", { length: 1000 }).notNull().default(""),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  createdAt: createdAt(),
  reviewedAt: time("reviewed_at"),
}, (table) => [
  uniqueIndex("portfolio_reports_once").on(table.profileId, table.reporterUserId),
  index("portfolio_reports_review_idx").on(table.status, table.createdAt),
  check("portfolio_reports_reason_check", sql`${table.reason} IN ('spam', 'copyright', 'harassment', 'privacy', 'other')`),
  check("portfolio_reports_status_check", sql`${table.status} IN ('pending', 'reviewed', 'dismissed')`),
]);

export const characters = pgTable("characters", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  name: varchar("name", { length: 120 }).notNull(),
  activeVersionId: uuid("active_version_id"),
  voiceProfileId: uuid("voice_profile_id").references((): AnyPgColumn => voiceProfiles.id, { onDelete: "set null" }),
  persona: jsonb("persona").$type<CharacterPersona>().notNull().default({}),
  personaRevision: integer("persona_revision").notNull().default(1),
  graphX: integer("graph_x"),
  graphY: integer("graph_y"),
  createdAt: createdAt(),
}, (table) => [
  index("characters_universe_idx").on(table.universeId),
  check("characters_persona_revision_check", sql`${table.personaRevision} > 0`),
]);

export const characterRelationships = pgTable("character_relationships", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  sourceCharacterId: uuid("source_character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  targetCharacterId: uuid("target_character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  label: varchar("label", { length: 80 }).notNull(),
  reverseLabel: varchar("reverse_label", { length: 80 }).notNull().default(""),
  category: varchar("category", { length: 48 }).notNull().default("other"),
  direction: varchar("direction", { length: 16, enum: relationshipDirections }).notNull().default("mutual"),
  status: varchar("status", { length: 32 }).notNull().default("active"),
  strength: integer("strength").notNull().default(3),
  description: text("description").notNull().default(""),
  storyLinks: jsonb("story_links").$type<RelationshipStoryLink[]>().notNull().default([]),
  revision: integer("revision").notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("character_relationships_universe_idx").on(table.universeId),
  index("character_relationships_source_idx").on(table.sourceCharacterId),
  index("character_relationships_target_idx").on(table.targetCharacterId),
  check("character_relationships_distinct_check", sql`${table.sourceCharacterId} <> ${table.targetCharacterId}`),
  check("character_relationships_label_check", sql`length(trim(${table.label})) > 0`),
  check("character_relationships_category_check", sql`length(trim(${table.category})) > 0`),
  check("character_relationships_direction_check", sql`${table.direction} IN ('oneWay', 'mutual')`),
  check("character_relationships_status_check", sql`length(trim(${table.status})) > 0`),
  check("character_relationships_strength_check", sql`${table.strength} BETWEEN 1 AND 5`),
  check("character_relationships_revision_check", sql`${table.revision} > 0`),
]);

export const characterVersions = pgTable("character_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  characterId: uuid("character_id").notNull().references(() => characters.id),
  version: integer("version_no").notNull(),
  label: varchar("label", { length: 80 }).notNull().default(""),
  identity: text("identity").notNull(),
  profile: jsonb("profile").$type<CharacterProfile>().notNull().default({}),
  revision: integer("revision").notNull().default(1),
  appearance: text("appearance").notNull().default(""),
  imageId: uuid("image_id").references(() => storedImages.id),
  approvedAt: time("approved_at"),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("character_versions_number_idx").on(table.characterId, table.version)]);

export const characterHistoryChangeTypes = [
  "created",
  "profile_edited",
  "persona_edited",
  "gallery_updated",
  "portrait_updated",
  "restored",
] as const;
export type CharacterHistoryChangeType = (typeof characterHistoryChangeTypes)[number];

export type CharacterHistorySnapshot = {
  identity: string;
  appearance: string;
  imageId: string | null;
  profile: CharacterProfile;
  persona: CharacterPersona;
  slots: Array<{ slot: string; assetId: string; notes: string }>;
};

export const characterHistory = pgTable("character_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  versionNumber: integer("version_number").notNull(),
  changeType: varchar("change_type", { length: 32 }).$type<CharacterHistoryChangeType>().notNull(),
  summary: varchar("summary", { length: 200 }).notNull().default(""),
  actorUserId: uuid("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  snapshot: jsonb("snapshot").$type<CharacterHistorySnapshot>().notNull(),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("character_history_char_version_idx").on(table.characterId, table.versionNumber),
  index("character_history_char_created_idx").on(table.characterId, table.createdAt),
  check(
    "character_history_change_type_check",
    sql`${table.changeType} IN ('created', 'profile_edited', 'persona_edited', 'gallery_updated', 'portrait_updated', 'restored')`,
  ),
]);

export const entityHistoryTypes = [
  "world_record",
  "location",
  "story",
  "timeline",
  "relationship_map",
  "place_map",
  "asset",
] as const;
export type EntityHistoryType = (typeof entityHistoryTypes)[number];

export const entityHistoryChangeTypes = [
  "created",
  "edited",
  "profile_edited",
  "archived",
  "restored_archive",
  "story_edited",
  "scene_created",
  "scene_edited",
  "scene_deleted",
  "scenes_reordered",
  "shot_created",
  "shot_edited",
  "shot_deleted",
  "shots_reordered",
  "dialogue_edited",
  "timeline_saved",
  "timeline_assembled",
  "relationship_created",
  "relationship_edited",
  "relationship_deleted",
  "connection_created",
  "connection_edited",
  "connection_deleted",
  "layout_saved",
  "asset_approved",
  "restored",
] as const;
export type EntityHistoryChangeType = (typeof entityHistoryChangeTypes)[number];

export const entityHistory = pgTable("entity_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  entityType: varchar("entity_type", { length: 32 }).$type<EntityHistoryType>().notNull(),
  entityId: uuid("entity_id").notNull(),
  versionNumber: integer("version_number").notNull(),
  changeType: varchar("change_type", { length: 32 }).$type<EntityHistoryChangeType>().notNull(),
  summary: varchar("summary", { length: 200 }).notNull().default(""),
  actorUserId: uuid("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("entity_history_entity_version_idx").on(table.entityType, table.entityId, table.versionNumber),
  index("entity_history_entity_created_idx").on(table.entityType, table.entityId, table.createdAt),
  index("entity_history_universe_idx").on(table.universeId),
  check(
    "entity_history_entity_type_check",
    sql`${table.entityType} IN ('world_record', 'location', 'story', 'timeline', 'relationship_map', 'place_map', 'asset')`,
  ),
]);

export const locations = pgTable("locations", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  name: varchar("name", { length: 120 }).notNull(),
  placeProfile: jsonb("place_profile").$type<PlaceProfile>().notNull().default({}),
  placeRevision: integer("place_revision").notNull().default(1),
  mapX: integer("map_x"),
  mapY: integer("map_y"),
  createdAt: createdAt(),
}, (table) => [
  index("locations_universe_idx").on(table.universeId),
  check("locations_place_revision_check", sql`${table.placeRevision} > 0`),
]);

export const locationConnections = pgTable("location_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  sourceLocationId: uuid("source_location_id").notNull().references(() => locations.id, { onDelete: "cascade" }),
  targetLocationId: uuid("target_location_id").notNull().references(() => locations.id, { onDelete: "cascade" }),
  label: varchar("label", { length: 80 }).notNull(),
  reverseLabel: varchar("reverse_label", { length: 80 }).notNull().default(""),
  category: varchar("category", { length: 48 }).notNull().default("route"),
  direction: varchar("direction", { length: 16, enum: locationConnectionDirections }).notNull().default("mutual"),
  status: varchar("status", { length: 32 }).notNull().default("open"),
  travelTime: varchar("travel_time", { length: 120 }).notNull().default(""),
  description: text("description").notNull().default(""),
  storyLinks: jsonb("story_links").$type<PlaceStoryLink[]>().notNull().default([]),
  revision: integer("revision").notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("location_connections_universe_idx").on(table.universeId),
  index("location_connections_source_idx").on(table.sourceLocationId),
  index("location_connections_target_idx").on(table.targetLocationId),
  check("location_connections_distinct_check", sql`${table.sourceLocationId} <> ${table.targetLocationId}`),
  check("location_connections_label_check", sql`length(trim(${table.label})) > 0`),
  check("location_connections_category_check", sql`length(trim(${table.category})) > 0`),
  check("location_connections_direction_check", sql`${table.direction} IN ('oneWay', 'mutual')`),
  check("location_connections_status_check", sql`length(trim(${table.status})) > 0`),
  check("location_connections_revision_check", sql`${table.revision} > 0`),
]);

export const locationVersions = pgTable("location_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  details: jsonb("details").$type<LocationDetails>().notNull().default({}),
  revision: integer("revision").notNull().default(1),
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
  season: integer("season"),
  episode: integer("episode"),
  narrative: text("narrative").notNull().default(""),
  style: varchar("style", { length: 160 }).notNull().default(""),
  deletedAt: time("deleted_at"),
  language: varchar("language", { length: 35 }).notNull(),
  revision: integer("revision").notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("stories_universe_idx").on(table.universeId),
  uniqueIndex("stories_episodes_idx").on(table.universeId, table.season, table.episode).where(sql`${table.deletedAt} IS NULL`),
  check("stories_episode_check", sql`(${table.season} IS NULL AND ${table.episode} IS NULL) OR
    (${table.season} IS NOT NULL AND ${table.episode} IS NOT NULL AND ${table.season} > 0 AND ${table.episode} > 0)`),
]);

export type SceneState = {
  outfit?: string;
  props?: string;
  time?: string;
  condition?: string;
  weather?: string;
  lighting?: string;
  mood?: string;
  custom?: Record<string, string>;
};

export type SceneCutGrammar = "continuous" | "j-cut" | "l-cut" | "match-cut" | "dissolve" | "fade-black" | "time-skip";

export type SceneContinuitySnapshot = {
  cutGrammar?: SceneCutGrammar;
  inheritedFromSceneId?: string | null;
  bridgeArrivalNote?: string;
  smoothnessScore?: number;
  screenDirection?: "left-to-right" | "right-to-left" | "toward-camera" | "away-from-camera" | "neutral";
  lightingPalette?: string;
  audioPreLapMs?: number;
};

export type ShotContinuityMeta = {
  isBridgeShot?: boolean;
  bridgeSourceSceneId?: string | null;
  relayFromShotId?: string | null;
  endFrameAssetId?: string | null;
  screenDirection?: "left-to-right" | "right-to-left" | "toward-camera" | "away-from-camera" | "neutral";
  continuityWeave?: string;
  autoSplitGroupId?: string | null;
  autoSplitIndex?: number | null;
  autoSplitTotal?: number | null;
};

export const scenes = pgTable("scenes", {
  id: uuid("id").primaryKey().defaultRandom(),
  storyId: uuid("story_id").notNull().references(() => stories.id),
  position: integer("position").notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  summary: text("summary").notNull().default(""),
  locationVersionId: uuid("location_version_id").references(() => locationVersions.id),
  cameraAngleMode: varchar("camera_angle_mode", { length: 12 }).$type<CameraAngleMode>().notNull().default("auto"),
  cameraAngle: varchar("camera_angle", { length: 32 }).$type<CameraAnglePreset>(),
  before: jsonb("state_before").$type<SceneState>().notNull().default({}),
  after: jsonb("state_after").$type<SceneState>().notNull().default({}),
  continuitySnapshot: jsonb("continuity_snapshot").$type<SceneContinuitySnapshot>().notNull().default({}),
  transition: text("transition").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  deletedAt: time("deleted_at"),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("scenes_order_idx").on(table.storyId, table.position)]);

export const shots = pgTable("shots", {
  id: uuid("id").primaryKey().defaultRandom(),
  sceneId: uuid("scene_id").notNull().references(() => scenes.id),
  position: integer("position").notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  action: text("action").notNull(),
  visualPrompt: text("visual_prompt").notNull().default(""),
  camera: varchar("camera", { length: 160 }).notNull().default(""),
  durationMs: integer("duration_ms").notNull(),
  characterVersionId: uuid("character_version_id").references(() => characterVersions.id),
  tailFrameAssetId: uuid("tail_frame_asset_id").references((): AnyPgColumn => storedImages.id, { onDelete: "set null" }),
  continuityMeta: jsonb("continuity_meta").$type<ShotContinuityMeta>().notNull().default({}),
  production: jsonb("production").$type<ShotProduction>().notNull().default({}),
  revision: integer("revision").notNull().default(1),
  deletedAt: time("deleted_at"),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("shots_order_idx").on(table.sceneId, table.position),
  check("shots_duration_check", sql`${table.durationMs} > 0`),
]);

export const dialogueLines = pgTable("dialogue_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  storyId: uuid("story_id").notNull().references(() => stories.id, { onDelete: "cascade" }),
  shotId: uuid("shot_id").notNull().references(() => shots.id, { onDelete: "cascade" }),
  speaker: varchar("speaker", { length: 120 }).notNull(),
  text: varchar("text", { length: 2000 }).notNull(),
  spokenLanguage: varchar("spoken_language", { length: 35 }).notNull(),
  voiceProfileCode: varchar("voice_profile_code", { length: 80 }).notNull(),
  voiceProfileVersion: integer("voice_profile_version").notNull(),
  voiceProfileVersionId: uuid("voice_profile_version_id").references((): AnyPgColumn => voiceProfileVersions.id, { onDelete: "set null" }),
  audioId: uuid("audio_id").references((): AnyPgColumn => storedImages.id),
  startMs: integer("start_ms").notNull(),
  endMs: integer("end_ms").notNull(),
  revision: integer("revision").notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("dialogue_lines_shot_order_idx").on(table.shotId, table.startMs, table.id),
  check("dialogue_lines_time_check", sql`${table.startMs} >= 0 AND ${table.endMs} > ${table.startMs}`),
  check("dialogue_lines_revision_check", sql`${table.revision} > 0 AND ${table.voiceProfileVersion} > 0`),
]);

export const storyAcknowledgments = pgTable("story_acknowledgments", {
  ownerId: uuid("owner_id").notNull().references(() => user.id),
  shotId: uuid("shot_id").notNull().references(() => shots.id),
  warningId: varchar("warning_id", { length: 64 }).notNull(),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("story_acknowledgments_owner_shot_warning").on(table.ownerId, table.shotId, table.warningId),
]);

export const storedImages = pgTable("stored_images", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  generationJobId: uuid("generation_job_id").unique().references((): AnyPgColumn => generationJobs.id),
  assetType: assetType("asset_type").notNull().default("image"),
  audioCategory: varchar("audio_category", { length: 24 }).$type<AudioAssetCategory>(),
  renderSource: varchar("render_source", { length: 24 }).notNull().default("upload"),
  originalName: varchar("original_name", { length: 180 }),
  title: varchar("title", { length: 120 }).notNull().default(""),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  folder: varchar("folder", { length: 80 }).notNull().default(""),
  parentAssetId: uuid("parent_asset_id").references((): AnyPgColumn => storedImages.id),
  originPrompt: text("origin_prompt").notNull().default(""),
  originProvider: varchar("origin_provider", { length: 160 }).notNull().default(""),
  syntheticPolicyVersion: varchar("synthetic_policy_version", { length: 48 }),
  archivedAt: time("archived_at"),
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

export const referenceSlots = [
  "masterSheet",
  "accessoriesSheet",
  "faceOnly",
] as const;
export const characterReferenceSlots = pgTable("character_reference_slots", {
  versionId: uuid("character_version_id").notNull().references(() => characterVersions.id),
  slot: varchar("slot", { length: 24, enum: referenceSlots }).notNull(),
  assetId: uuid("asset_id").notNull().references(() => storedImages.id),
  notes: varchar("notes", { length: 500 }).notNull().default(""),
  createdAt: createdAt(),
}, (table) => [primaryKey({ columns: [table.versionId, table.slot] })]);

export const worldRecordKinds = ["style", "region", "organization", "culture", "history", "rule", "power", "prop", "lore"] as const;
export type WorldDetails = {
  medium?: string; palette?: string; camera?: string; mood?: string; lighting?: string;
  aspectRatio?: string; constraints?: string; chronology?: string;
  condition?: string; ownerId?: string | null; locationId?: string | null;
  relatedRecordId?: string | null; storyId?: string | null;
  referenceImageIds?: string[];
  mechanicsVideoId?: string | null;
  history?: { storyId: string; ownerId?: string | null; locationId?: string | null; condition: string }[];
};
export const worldRecords = pgTable("world_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  kind: varchar("kind", { length: 48 }).notNull(),
  activeVersion: integer("active_version"),
  profile: jsonb("profile").$type<WorldProfile>().notNull().default({}),
  profileRevision: integer("profile_revision").notNull().default(1),
  archivedAt: time("archived_at"),
  createdAt: createdAt(),
}, (table) => [
  index("world_records_universe").on(table.universeId, table.kind),
  check("world_records_kind_check", sql`length(trim(${table.kind})) > 0`),
  check("world_records_profile_revision_check", sql`${table.profileRevision} > 0`),
]);
export const worldRecordVersions = pgTable("world_record_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  recordId: uuid("record_id").notNull().references(() => worldRecords.id),
  version: integer("version_number").notNull(),
  revision: integer("revision").notNull().default(1),
  title: varchar("title", { length: 120 }).notNull(),
  description: text("description").notNull().default(""),
  details: jsonb("details").$type<WorldDetails>().notNull().default({}),
  referenceId: uuid("reference_id").references(() => storedImages.id),
  approvedAt: time("approved_at"),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("world_record_versions_number").on(table.recordId, table.version)]);

export const projectFolders = pgTable("project_folders", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("project_folders_owner_name_idx").on(table.userId, sql`lower(${table.name})`),
  check("project_folders_name_check", sql`length(trim(${table.name})) > 0`),
]);

export const projectTemplates = pgTable("project_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").references(() => user.id, { onDelete: "cascade" }),
  scope: varchar("scope", { length: 16, enum: templateScopes }).notNull(),
  sourceTemplateOrigin: varchar("source_template_origin", { length: 24, enum: templateOrigins }).notNull().default("original"),
  sourceTemplateId: uuid("source_template_id").references((): AnyPgColumn => projectTemplates.id, { onDelete: "set null" }),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description").notNull().default(""),
  genre: varchar("genre", { length: 80 }).notNull().default(""),
  projectLanguage: varchar("project_language", { length: 35 }).notNull().default("en"),
  category: varchar("category", { length: 48 }).notNull().default("general"),
  published: boolean("published").notNull().default(true),
  snapshot: jsonb("snapshot").$type<ProjectTemplateSnapshot>().notNull(),
  stats: jsonb("stats").$type<TemplateStats>().notNull(),
  revision: integer("revision").notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("project_templates_owner_idx").on(table.ownerUserId, table.createdAt),
  index("project_templates_scope_published_idx").on(table.scope, table.published, table.createdAt),
  check("project_templates_scope_owner_check", sql`(${table.scope} = 'global' AND ${table.ownerUserId} IS NULL) OR (${table.scope} = 'personal' AND ${table.ownerUserId} IS NOT NULL)`),
  check("project_templates_origin_check", sql`${table.sourceTemplateOrigin} IN ('original', 'verdant', 'global_template', 'community_template')`),
  check("project_templates_name_check", sql`length(trim(${table.name})) > 0`),
  check("project_templates_category_check", sql`length(trim(${table.category})) > 0`),
  check("project_templates_revision_check", sql`${table.revision} > 0`),
]);

export const universePreferences = pgTable("universe_preferences", {
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  folderId: uuid("folder_id").references(() => projectFolders.id, { onDelete: "set null" }),
  favorite: boolean("favorite").notNull().default(false),
  lastStoryId: uuid("last_story_id").references(() => stories.id, { onDelete: "set null" }),
  lastMode: varchar("last_mode", { length: 20 }).$type<StudioMode>().notNull().default("overview"),
  playheadMs: integer("playhead_ms").notNull().default(0),
  selectedClipId: uuid("selected_clip_id"),
  lastOpenedAt: time("last_opened_at"),
}, (table) => [
  primaryKey({ columns: [table.userId, table.universeId], name: "universe_preferences_pk" }),
  index("universe_preferences_folder_idx").on(table.folderId),
  check("universe_preferences_playhead_check", sql`${table.playheadMs} >= 0`),
]);

export const storyTimelines = pgTable("story_timelines", {
  storyId: uuid("story_id").primaryKey().references(() => stories.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull().default(1),
  composition: jsonb("composition").$type<Composition>().notNull(),
  updatedBy: uuid("updated_by").notNull().references(() => user.id),
  updatedAt: updatedAt(),
}, (table) => [
  check("story_timelines_revision_check", sql`${table.revision} > 0`),
]);

export const timelineCheckpoints = pgTable("timeline_checkpoints", {
  id: uuid("id").primaryKey().defaultRandom(),
  storyId: uuid("story_id").notNull().references(() => stories.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  revision: integer("revision").notNull(),
  composition: jsonb("composition").$type<Composition>().notNull(),
  createdBy: uuid("created_by").notNull().references(() => user.id),
  createdAt: createdAt(),
}, (table) => [
  index("timeline_checkpoints_story_idx").on(table.storyId, table.createdAt),
  check("timeline_checkpoints_revision_check", sql`${table.revision} > 0`),
]);

export const renderJobStatuses = ["QUEUED", "PROCESSING", "COMPLETED", "FAILED"] as const;
export const renderJobs = pgTable("render_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  outputAssetId: uuid("output_asset_id").notNull().unique().references(() => storedImages.id),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  status: varchar("status", { length: 16, enum: renderJobStatuses }).notNull().default("QUEUED"),
  attempts: integer("attempts").notNull().default(0),
  attempt: uuid("attempt"),
  manifest: jsonb("manifest").$type<RenderManifest>().notNull(),
  errorCode: varchar("error_code", { length: 48 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("render_jobs_owner_key").on(table.ownerUserId, table.idempotencyKey),
  index("render_jobs_owner_created_idx").on(table.ownerUserId, table.createdAt),
  check("render_jobs_status_check", sql`${table.status} IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED')`),
]);

export type LayeredRenderManifest = {
  schemaVersion: 2;
  storyId: string;
  revision: number;
  width: number;
  height: number;
  qualityHeight?: 720 | 1080;
  durationMs: number;
  fps?: number;
  watermark?: boolean;
  masterAudioPreset?: "raw" | "youtube_14" | "cinema_24" | "mobile_clarity";
  provenanceComment?: string;
  antiBandingExport?: boolean;
  range: TimeRange;
  composition: Composition;
  retryJobId?: string;
};

export type RenderManifest = LayeredRenderManifest;

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorUserId: uuid("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  action: varchar("action", { length: 80 }).notNull(),
  entityType: varchar("entity_type", { length: 48 }).notNull().default("unknown"),
  entityId: uuid("entity_id").notNull(),
  details: jsonb("details").$type<Record<string, string | number | boolean | null>>().notNull().default({}),
  createdAt: createdAt(),
}, (table) => [
  index("audit_logs_actor_created_idx").on(table.actorUserId, table.createdAt),
  index("audit_logs_entity_idx").on(table.entityType, table.entityId, table.createdAt),
]);

export const priceDriftStatuses = ["ok", "warning", "exceeded"] as const;
export type PriceDriftStatus = (typeof priceDriftStatuses)[number];

export const generationModelCatalog = pgTable("generation_model_catalog", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: varchar("code", { length: 40 }).notNull(),
  version: integer("version").notNull(),
  active: boolean("active").notNull().default(true),
  enabled: boolean("enabled").notNull().default(true),
  credits: integer("credits").notNull(),
  kind: varchar("kind", { length: 16 }).$type<ModelKind>().notNull().default("image"),
  displayName: varchar("display_name", { length: 80 }).notNull().default(""),
  provider: varchar("provider", { length: 24 }).$type<ModelProvider>().notNull().default("elevenlabs"),
  endpoint: varchar("endpoint", { length: 160 }).notNull().default(""),
  tier: varchar("tier", { length: 16 }).$type<ModelTier>().notNull().default("standard"),
  estimatedCostMicroUsd: bigint("estimated_cost_micro_usd", { mode: "number" }).notNull().default(0),
  syncedUnitPriceMicroUsd: bigint("synced_unit_price_micro_usd", { mode: "number" }),
  priceDriftStatus: varchar("price_drift_status", { length: 16 }).$type<PriceDriftStatus>().notNull().default("ok"),
  lastSyncedAt: time("last_synced_at"),
  capabilities: jsonb("capabilities").$type<ModelCapabilities>().notNull().default({}),
  sortOrder: integer("sort_order").notNull().default(100),
  updatedBy: uuid("updated_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("generation_model_catalog_version_idx").on(table.code, table.version),
  uniqueIndex("generation_model_catalog_active_idx").on(table.code).where(sql`${table.active}`),
  check("generation_model_catalog_version_check", sql`${table.version} > 0 AND ${table.credits} > 0`),
  check("generation_model_catalog_kind_check", sql`${table.kind} IN ('image', 'video', 'llm', 'audio')`),
  check("generation_model_catalog_tier_check", sql`${table.tier} IN ('draft', 'standard', 'premium')`),
  check("generation_model_catalog_cost_check", sql`${table.estimatedCostMicroUsd} >= 0`),
  check("generation_model_catalog_drift_check", sql`${table.priceDriftStatus} IN ('ok', 'warning', 'exceeded')`),
]);

export const systemHeartbeats = pgTable("system_heartbeats", {
  process: varchar("process", { length: 32 }).primaryKey(),
  lastSeenAt: time("last_seen_at").notNull(),
});

export const generationStatus = pgEnum("generation_status", [
  "QUEUED", "PROCESSING", "SAVING", "COMPLETED", "FAILED", "CANCELLED", "RECONCILIATION",
]);

export const generationQuotes = pgTable("generation_quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  universeId: uuid("universe_id").notNull().references(() => universes.id),
  shotId: uuid("shot_id").references(() => shots.id),
  contextDigest: varchar("context_digest", { length: 64 }),
  modelCode: varchar("model_code", { length: 40 }).notNull(),
  modelVersion: integer("model_version").notNull(),
  kind: varchar("kind", { length: 16 }).notNull().default("image"),
  providerMode: varchar("provider_mode", { length: 16 }).notNull().default("mock"),
  providerConsentVersion: varchar("provider_consent_version", { length: 48 }),
  parameters: jsonb("parameters").$type<{
    prompt?: string;
    text?: string;
    language?: string;
    feature?: "general" | "character" | "world" | "place" | "scene" | "shot" | "editor" | "auto-caption" | "visual-consistency" | "audio-lab" | "trailer";
    title?: string;
    folder?: string;
    aspectRatio?: "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
    characterVersionId?: string;
    customLookIndex?: number;
    characterRevision?: number;
    locationVersionId?: string;
    worldRecordId?: string;
    storyId?: string;
    sceneId?: string;
    targetSlot?: string;
    scope?: string;
    durationMs?: number;
    durationSeconds?: number;
    endReferenceId?: string;
    audioReferenceId?: string;
    videoReferenceId?: string;
    videoInputMode?: "start_frame" | "start_end_frame" | "reference_ingredients" | "multi_angle_sequence" | "text_only";
    referenceRoles?: Array<{ assetId: string; role: string; label?: string; cutTimeSec?: number }>;
    audioMode?: "silent" | "diegetic_only" | "diegetic_and_dialogue" | "full_score";
    facePatchBox?: {
      sourceAssetId: string;
      x: number;
      y: number;
      size: number;
      featherPx?: number;
    };
    zeroDriftComposite?: boolean;
    dialogueId?: string;
    dialogueRevision?: number;
    dialogueSourceText?: string;
    voiceSpeed?: number;
    voiceStability?: number;
    voiceSimilarityBoost?: number;
    voiceStyle?: number;
    voiceSpeakerBoost?: boolean;
    voiceProfileVersionId?: string;
    negativePrompt?: string;
    voiceProfileCode?: string;
    seed?: number;
    generateAudio?: boolean;
    resolution?: string;
    enhanceVisualPromptEn?: boolean;
    relayFromShotId?: string;
    continuityWeave?: string;
    preflightWarnings?: ContinuityWarning[];
    audioCategory?: AudioAssetCategory;
    loop?: boolean;
    promptInfluence?: number;
    forceInstrumental?: boolean;
    lyricsText?: string;
    dialogueInputs?: Array<{ text: string; voiceId: string; speaker?: string }>;
    targetLanguage?: string;
    sourceLanguage?: string;
    voiceDescription?: string;
    sampleText?: string;
    removeBackgroundNoise?: boolean;
    autoMode?: boolean;
    cameraAngleMode?: CameraAngleMode;
    cameraAngle?: CameraAnglePreset | null;
    previewMode?: "animatic_sheet" | "draft_motion";
    sheetLayout?: {
      cols: number;
      rows: number;
      shotIds?: string[];
      lookIndices?: number[];
      propIds?: string[];
      panelCount?: number;
      panelLabels?: string[];
    };
    accessoryItems?: string[];
    locationMultiAngle?: boolean;
    sheetMode?: "headless_3panel" | "classic_turnaround";
    organicRealism?: boolean;
    videoReferenceIds?: string[];
    audioReferenceIds?: string[];
    inpaintMaskAssetId?: string;
    collageMode?: boolean;
    contactShotLead?: boolean;
    multiTakeBatchId?: string;
    autoChunkPlan?: {
      segmentsSeconds: number[];
      currentIndex: number;
      shotId: string;
    };
    grayClayStep?: "clay" | "textured";
    stemVariation?: "two_stems_v1" | "six_stems_v1";
  }>().notNull().default({}),
  taskInput: jsonb("task_input").$type<unknown>(),
  prompt: text("prompt").notNull(),
  compiledPrompt: text("compiled_prompt").notNull().default(""),
  negativePrompt: text("negative_prompt").notNull().default(""),
  contextSources: jsonb("context_sources").$type<ContextSourceRef[]>().notNull().default([]),
  referenceId: uuid("reference_id").references((): AnyPgColumn => storedImages.id),
  endReferenceId: uuid("end_reference_id").references((): AnyPgColumn => storedImages.id, { onDelete: "set null" }),
  audioReferenceId: uuid("audio_reference_id").references((): AnyPgColumn => storedImages.id, { onDelete: "set null" }),
  videoReferenceId: uuid("video_reference_id").references((): AnyPgColumn => storedImages.id, { onDelete: "set null" }),
  durationSeconds: integer("duration_seconds"),
  referenceIds: jsonb("reference_ids").$type<string[]>().notNull().default([]),
  credits: integer("credits").notNull(),
  estimatedProviderCost: bigint("estimated_provider_cost_micro_usd", { mode: "number" }),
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
  provider: varchar("provider", { length: 24 }),
  modelCode: varchar("model_code", { length: 40 }),
  modelVersion: integer("model_version"),
  estimatedPriceMicroUsd: bigint("estimated_price_micro_usd", { mode: "number" }),
  actualPriceMicroUsd: bigint("actual_price_micro_usd", { mode: "number" }),
  providerState: varchar("provider_state", { length: 24 }).notNull().default("NOT_SUBMITTED"),
  priority: integer("priority").notNull().default(0),
  providerBudget: bigint("provider_budget_micro_usd", { mode: "number" }),
  providerEndpoint: varchar("provider_endpoint", { length: 160 }),
  providerRequestId: varchar("provider_request_id", { length: 160 }),
  providerKeyId: uuid("provider_key_id").references((): AnyPgColumn => providerApiKeys.id, { onDelete: "set null" }),
  errorCode: varchar("error_code", { length: 48 }),
  moderationPolicyVersion: varchar("moderation_policy_version", { length: 48 }),
  result: jsonb("result").$type<unknown>(),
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
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  planId: uuid("plan_id").notNull().references(() => plans.id),
  billingInterval: varchar("billing_interval", { length: 10 }).$type<BillingInterval>().notNull().default("month"),
  periodStart: time("period_start").notNull(),
  periodEnd: time("period_end").notNull(),
  creditCyclesGranted: integer("credit_cycles_granted").notNull().default(1),
  nextCreditDripAt: time("next_credit_drip_at"),
  scheduledPlanId: uuid("scheduled_plan_id").references(() => plans.id),
  scheduledBillingInterval: varchar("scheduled_billing_interval", { length: 10 }).$type<BillingInterval>(),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  paymentMode: varchar("payment_mode", { length: 16 }).notNull().default("mock"),
  providerSubscriptionId: varchar("provider_subscription_id", { length: 80 }),
  providerCustomerId: varchar("provider_customer_id", { length: 80 }),
  providerStatus: varchar("provider_status", { length: 24 }),
  lastProviderEventAt: time("last_provider_event_at"),
  endedAt: time("ended_at"),
  updatedAt: updatedAt(),
}, (table) => [
  primaryKey({ columns: [table.ownerUserId, table.paymentMode], name: "mock_subscriptions_pk" }),
  index("mock_subscriptions_provider_sub_idx").on(table.paymentMode, table.providerSubscriptionId)
    .where(sql`${table.providerSubscriptionId} IS NOT NULL`),
  check("mock_subscriptions_period_check", sql`${table.periodEnd} > ${table.periodStart}`),
  check("mock_subscriptions_interval_check", sql`${table.billingInterval} IN ('month', 'year')`),
  check("mock_subscriptions_scheduled_interval_check", sql`${table.scheduledBillingInterval} IS NULL OR ${table.scheduledBillingInterval} IN ('month', 'year')`),
  check("mock_subscriptions_provider_status_check", sql`${table.providerStatus} IS NULL OR ${table.providerStatus} IN ('pending', 'active', 'past_due', 'on_hold', 'paused', 'cancelled', 'failed', 'expired')`),
  check("mock_subscriptions_cycles_check", sql`${table.creditCyclesGranted} >= 1`),
]);

export const voucherDiscountTypes = ["percentage", "fixed", "percentage_capped"] as const;
export const voucherAppliesTo = ["all", "subscription", "topup"] as const;
export const voucherRedemptionStatuses = ["RESERVED", "REDEEMED", "RELEASED", "REFUNDED"] as const;

export const vouchers = pgTable("vouchers", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description").notNull().default(""),
  discountType: varchar("discount_type", { length: 24, enum: voucherDiscountTypes }).notNull(),
  percentBps: integer("percent_bps"),
  fixedAmountCents: integer("fixed_amount_cents"),
  maxDiscountCents: integer("max_discount_cents"),
  minPurchaseCents: integer("min_purchase_cents").notNull().default(0),
  appliesTo: varchar("applies_to", { length: 16, enum: voucherAppliesTo }).notNull().default("all"),
  allowedPlanCodes: jsonb("allowed_plan_codes").$type<string[] | null>(),
  startsAt: time("starts_at"),
  expiresAt: time("expires_at"),
  maxTotalUses: integer("max_total_uses"),
  maxUsesPerUser: integer("max_uses_per_user"),
  recurringCycles: integer("recurring_cycles"),
  firstPurchaseOnly: boolean("first_purchase_only").notNull().default(false),
  isFreePlanVoucher: boolean("is_free_plan_voucher").notNull().default(false),
  isPublicPromo: boolean("is_public_promo").notNull().default(false),
  active: boolean("active").notNull().default(true),
  dodoDiscountCode: varchar("dodo_discount_code", { length: 32 }),
  dodoDiscountId: varchar("dodo_discount_id", { length: 80 }),
  dodoSyncedAt: time("dodo_synced_at"),
  createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  check("vouchers_code_upper_check", sql`${table.code} = upper(${table.code}) AND length(trim(${table.code})) >= 3`),
  check("vouchers_discount_type_check", sql`${table.discountType} IN ('percentage', 'fixed', 'percentage_capped')`),
  check("vouchers_applies_to_check", sql`${table.appliesTo} IN ('all', 'subscription', 'topup')`),
  check("vouchers_amounts_check", sql`
    ${table.minPurchaseCents} >= 0
    AND (${table.percentBps} IS NULL OR ${table.percentBps} BETWEEN 1 AND 10000)
    AND (${table.fixedAmountCents} IS NULL OR ${table.fixedAmountCents} > 0)
    AND (${table.maxDiscountCents} IS NULL OR ${table.maxDiscountCents} > 0)
    AND (${table.maxTotalUses} IS NULL OR ${table.maxTotalUses} > 0)
    AND (${table.maxUsesPerUser} IS NULL OR ${table.maxUsesPerUser} > 0)
    AND (${table.recurringCycles} IS NULL OR ${table.recurringCycles} > 0)
  `),
]);

export const checkoutIntents = pgTable("checkout_intents", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  key: varchar("idempotency_key", { length: 128 }).notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  code: varchar("code", { length: 16 }).notNull(),
  billingInterval: varchar("billing_interval", { length: 10 }).$type<BillingInterval>().notNull().default("month"),
  planId: uuid("plan_id").references(() => plans.id),
  priceCents: integer("price_cents").notNull(),
  originalPriceCents: integer("original_price_cents"),
  discountCents: integer("discount_cents").notNull().default(0),
  voucherId: uuid("voucher_id").references(() => vouchers.id, { onDelete: "set null" }),
  voucherCode: varchar("voucher_code", { length: 32 }),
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
  check("checkout_intents_interval_check", sql`${table.billingInterval} IN ('month', 'year')`),
  check("checkout_intents_amounts", sql`${table.priceCents} >= 0 AND ${table.credits} > 0 AND ${table.discountCents} >= 0`),
]);

export const referralStatuses = [
  "ATTRIBUTED",
  "PENDING_MATURATION",
  "REWARDED",
  "HOLD_REVIEW",
  "CLAWED_BACK",
  "REJECTED",
] as const;
export type ReferralStatus = (typeof referralStatuses)[number];

export const referralCodes = pgTable("referral_codes", {
  userId: uuid("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  code: varchar("code", { length: 24 }).notNull().unique(),
  customEditedAt: time("custom_edited_at"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const referrals = pgTable("referrals", {
  id: uuid("id").primaryKey().defaultRandom(),
  referrerUserId: uuid("referrer_user_id").notNull().references(() => user.id),
  refereeUserId: uuid("referee_user_id").notNull().unique().references(() => user.id),
  codeUsed: varchar("code_used", { length: 24 }).notNull(),
  paymentMode: varchar("payment_mode", { length: 16 }).notNull().default("mock"),
  status: varchar("status", { length: 24 }).$type<ReferralStatus>().notNull().default("ATTRIBUTED"),
  qualifyingIntentId: uuid("qualifying_intent_id").references(() => checkoutIntents.id, { onDelete: "set null" }),
  providerPaymentId: varchar("provider_payment_id", { length: 80 }),
  referrerCredits: integer("referrer_credits").notNull().default(0),
  refereeCredits: integer("referee_credits").notNull().default(0),
  referrerGrantId: uuid("referrer_grant_id").references(() => creditGrants.id, { onDelete: "set null" }),
  refereeGrantId: uuid("referee_grant_id").references(() => creditGrants.id, { onDelete: "set null" }),
  signupIpHash: varchar("signup_ip_hash", { length: 64 }),
  holdReason: varchar("hold_reason", { length: 120 }),
  maturesAt: time("matures_at"),
  rewardedAt: time("rewarded_at"),
  clawedBackAt: time("clawed_back_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("referrals_referrer_idx").on(table.referrerUserId, table.createdAt),
  index("referrals_status_idx").on(table.status, table.maturesAt),
  index("referrals_ip_created_idx").on(table.signupIpHash, table.createdAt),
  check("referrals_not_self_check", sql`${table.referrerUserId} <> ${table.refereeUserId}`),
  check("referrals_status_check", sql`${table.status} IN ('ATTRIBUTED', 'PENDING_MATURATION', 'REWARDED', 'HOLD_REVIEW', 'CLAWED_BACK', 'REJECTED')`),
  check("referrals_credits_check", sql`${table.referrerCredits} >= 0 AND ${table.refereeCredits} >= 0`),
]);

export const referralMilestones = pgTable("referral_milestones", {
  id: uuid("id").primaryKey().defaultRandom(),
  referrerUserId: uuid("referrer_user_id").notNull().references(() => user.id),
  paymentMode: varchar("payment_mode", { length: 16 }).notNull(),
  tierThreshold: integer("tier_threshold").notNull(),
  bonusCredits: integer("bonus_credits").notNull(),
  grantId: uuid("grant_id").references(() => creditGrants.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("referral_milestones_unique_idx").on(table.referrerUserId, table.paymentMode, table.tierThreshold),
  check("referral_milestones_positive", sql`${table.tierThreshold} > 0 AND ${table.bonusCredits} > 0`),
]);

export const voucherRedemptions = pgTable("voucher_redemptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  voucherId: uuid("voucher_id").notNull().references(() => vouchers.id, { onDelete: "cascade" }),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  checkoutIntentId: uuid("checkout_intent_id").notNull().unique().references(() => checkoutIntents.id, { onDelete: "cascade" }),
  paymentMode: varchar("payment_mode", { length: 16 }).notNull(),
  userEmailSnapshot: varchar("user_email_snapshot", { length: 320 }),
  itemKind: varchar("item_kind", { length: 24 }),
  itemCode: varchar("item_code", { length: 32 }),
  billingInterval: varchar("billing_interval", { length: 10 }).$type<BillingInterval>(),
  providerPaymentId: varchar("provider_payment_id", { length: 80 }),
  providerSubscriptionId: varchar("provider_subscription_id", { length: 80 }),
  clientIpHash: varchar("client_ip_hash", { length: 64 }),
  originalPriceCents: integer("original_price_cents").notNull(),
  discountCents: integer("discount_cents").notNull(),
  finalPriceCents: integer("final_price_cents").notNull(),
  status: varchar("status", { length: 16, enum: voucherRedemptionStatuses }).notNull().default("RESERVED"),
  settledAt: time("settled_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("voucher_redemptions_voucher_status_idx").on(table.voucherId, table.status),
  index("voucher_redemptions_owner_voucher_idx").on(table.ownerUserId, table.voucherId, table.status),
  index("voucher_redemptions_created_idx").on(table.createdAt),
  check("voucher_redemptions_status_check", sql`${table.status} IN ('RESERVED', 'REDEEMED', 'RELEASED', 'REFUNDED')`),
]);

export const mcpTokens = pgTable("mcp_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  tokenPrefix: varchar("token_prefix", { length: 16 }).notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  encryptedToken: text("encrypted_token"),
  scopes: jsonb("scopes").$type<McpScope[]>().notNull().default(["read"]),
  expiresAt: time("expires_at"),
  lastUsedAt: time("last_used_at"),
  revokedAt: time("revoked_at"),
  createdAt: createdAt(),
}, (table) => [
  index("mcp_tokens_user_idx").on(table.userId, table.createdAt),
]);

export const paymentWebhookEvents = pgTable("payment_webhook_events", {
  eventId: varchar("event_id", { length: 128 }).primaryKey(),
  paymentMode: varchar("payment_mode", { length: 16 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  receivedAt: time("received_at").notNull().defaultNow(),
});

export const paymentWebhookFailures = pgTable("payment_webhook_failures", {
  eventId: varchar("event_id", { length: 128 }).primaryKey(),
  paymentMode: varchar("payment_mode", { length: 8 }).notNull(),
  failureCode: varchar("failure_code", { length: 48 }).notNull(),
  attempts: integer("attempts").notNull().default(1),
  lastSeenAt: time("last_seen_at").notNull().defaultNow(),
}, (table) => [
  index("payment_webhook_failures_last_seen_idx").on(table.lastSeenAt),
  check("payment_webhook_failures_mode_check", sql`${table.paymentMode} IN ('test', 'live')`),
  check("payment_webhook_failures_attempts_check", sql`${table.attempts} > 0`),
]);

export const mockPaymentEvents = pgTable("mock_payment_events", {
  key: text("event_key").primaryKey(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  intentId: uuid("intent_id").references(() => checkoutIntents.id),
  type: varchar("type", { length: 24 }).notNull(),
  createdAt: createdAt(),
});

export const billingReviews = pgTable("billing_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  intentId: uuid("intent_id").references(() => checkoutIntents.id),
  providerPaymentId: varchar("provider_payment_id", { length: 80 }).notNull(),
  paymentMode: varchar("payment_mode", { length: 8 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  resolvedAt: time("resolved_at"),
  resolvedBy: uuid("resolved_by").references(() => user.id),
  resolution: varchar("resolution", { length: 32 }),
  note: varchar("note", { length: 500 }),
  createdAt: createdAt(),
}, (table) => [
  index("billing_reviews_intent_idx").on(table.intentId),
  uniqueIndex("billing_reviews_open_provider_payment_idx").on(table.providerPaymentId)
    .where(sql`${table.resolvedAt} IS NULL`),
  index("billing_reviews_open_created_idx").on(table.createdAt).where(sql`${table.resolvedAt} IS NULL`),
  check("billing_reviews_payment_mode_check", sql`${table.paymentMode} IN ('mock', 'test', 'live')`),
  check("billing_reviews_resolution_check", sql`
    (${table.resolvedAt} IS NULL AND ${table.resolvedBy} IS NULL AND ${table.resolution} IS NULL) OR
    (${table.resolvedAt} IS NOT NULL AND ${table.resolvedBy} IS NOT NULL AND ${table.resolution} IS NOT NULL)
  `),
]);

export const refundRequests = pgTable("refund_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  checkoutIntentId: uuid("checkout_intent_id").notNull().references(() => checkoutIntents.id),
  paymentMode: varchar("payment_mode", { length: 8 }).notNull(),
  providerPaymentId: varchar("provider_payment_id", { length: 80 }),
  grantId: uuid("grant_id").references(() => creditGrants.id),
  status: varchar("status", { length: 24 }).$type<RefundRequestStatus>().notNull().default("PENDING_REVIEW"),
  reasonCategory: varchar("reason_category", { length: 40 }).$type<RefundReasonCategory>().notNull(),
  reasonDetails: varchar("reason_details", { length: 1000 }).notNull(),
  eligibilityTier: varchar("eligibility_tier", { length: 32 }).$type<RefundEligibilityTier>().notNull(),
  eligibilitySnapshot: jsonb("eligibility_snapshot").$type<RefundEligibilitySnapshot>().notNull(),
  dodoRefundId: varchar("dodo_refund_id", { length: 80 }),
  refundedAmountCents: integer("refunded_amount_cents"),
  refundFeeCents: integer("refund_fee_cents"),
  currency: varchar("currency", { length: 8 }).notNull().default("USD"),
  networkReference: varchar("network_reference", { length: 120 }),
  networkReferenceType: varchar("network_reference_type", { length: 40 }).$type<RefundNetworkReferenceType>(),
  networkReferenceUpdatedAt: time("network_reference_updated_at"),
  providerFailureCode: varchar("provider_failure_code", { length: 64 }),
  providerFailureMessage: varchar("provider_failure_message", { length: 500 }),
  reviewedBy: uuid("reviewed_by").references(() => user.id),
  reviewedAt: time("reviewed_at"),
  adminDecisionNote: varchar("admin_decision_note", { length: 500 }),
  completedAt: time("completed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("refund_requests_active_intent_uidx").on(table.checkoutIntentId)
    .where(sql`${table.status} IN ('PENDING_REVIEW', 'APPROVED_PROCESSING', 'REFUNDED')`),
  index("refund_requests_owner_created_idx").on(table.ownerUserId, table.createdAt),
  index("refund_requests_status_created_idx").on(table.status, table.createdAt),
  index("refund_requests_reason_created_idx").on(table.reasonCategory, table.createdAt),
  index("refund_requests_provider_payment_idx").on(table.providerPaymentId),
  index("refund_requests_dodo_refund_idx").on(table.dodoRefundId),
  check("refund_requests_payment_mode_check", sql`${table.paymentMode} IN ('mock', 'test', 'live')`),
  check("refund_requests_status_check", sql`${table.status} IN ('PENDING_REVIEW', 'APPROVED_PROCESSING', 'REFUNDED', 'REJECTED', 'FAILED', 'WITHDRAWN')`),
  check("refund_requests_eligibility_check", sql`${table.eligibilityTier} IN ('STANDARD_ELIGIBLE', 'EXCEPTION_REVIEW_ONLY')`),
]);

export const refundRetentionEvents = pgTable("refund_retention_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id),
  checkoutIntentId: uuid("checkout_intent_id").notNull().references(() => checkoutIntents.id),
  paymentMode: varchar("payment_mode", { length: 8 }).notNull(),
  eventType: varchar("event_type", { length: 24 }).$type<RefundRetentionEventType>().notNull(),
  reasonCategory: varchar("reason_category", { length: 40 }).$type<RefundReasonCategory>(),
  alternativeAction: varchar("alternative_action", { length: 32 }).$type<RefundAlternativeAction>(),
  refundRequestId: uuid("refund_request_id").references(() => refundRequests.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (table) => [
  index("refund_retention_events_created_idx").on(table.createdAt),
  index("refund_retention_events_reason_idx").on(table.reasonCategory, table.createdAt),
  index("refund_retention_events_owner_intent_idx").on(table.ownerUserId, table.checkoutIntentId),
  check("refund_retention_events_mode_check", sql`${table.paymentMode} IN ('mock', 'test', 'live')`),
  check("refund_retention_events_type_check", sql`${table.eventType} IN ('FLOW_OPENED', 'REASON_SELECTED', 'ALTERNATIVE_CHOSEN', 'REQUEST_SUBMITTED')`),
]);

export const appSettings = pgTable("app_settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: uuid("updated_by").references(() => user.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

export const supportChatMessageStatuses = [
  "answered",
  "blocked_injection",
  "blocked_off_topic",
  "blocked_spam",
  "out_of_scope",
  "rate_limited",
] as const;
export type SupportChatMessageStatus = (typeof supportChatMessageStatuses)[number];

export const supportChatSessions = pgTable("support_chat_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionTokenHash: varchar("session_token_hash", { length: 64 }).unique(),
  userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
  visitorHash: varchar("visitor_hash", { length: 32 }).notNull().default(""),
  locale: varchar("locale", { length: 8 }).notNull().default("en"),
  messageCount: integer("message_count").notNull().default(0),
  blockedCount: integer("blocked_count").notNull().default(0),
  lastModelUsed: varchar("last_model_used", { length: 120 }).notNull().default("rag-local"),
  archivedAt: time("archived_at"),
  lastMessageAt: time("last_message_at").notNull().defaultNow(),
  createdAt: createdAt(),
}, (table) => [
  index("support_chat_sessions_user_active_idx").on(table.userId, table.archivedAt, table.lastMessageAt),
  index("support_chat_sessions_last_msg_idx").on(table.lastMessageAt),
]);

export const supportChatMessages = pgTable("support_chat_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => supportChatSessions.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 16 }).notNull(),
  content: text("content").notNull(),
  detectedLocale: varchar("detected_locale", { length: 8 }).notNull().default("en"),
  status: varchar("status", { length: 24 }).$type<SupportChatMessageStatus>().notNull().default("answered"),
  responseMode: varchar("response_mode", { length: 16 }).notNull().default("mock"),
  modelUsed: varchar("model_used", { length: 120 }).notNull().default("rag-local"),
  sources: jsonb("sources").$type<Array<{ title: string; href?: string }>>().notNull().default([]),
  latencyMs: integer("latency_ms").notNull().default(0),
  createdAt: createdAt(),
}, (table) => [
  index("support_chat_messages_session_created_idx").on(table.sessionId, table.createdAt),
  index("support_chat_messages_status_created_idx").on(table.status, table.createdAt),
  check("support_chat_messages_role_check", sql`${table.role} IN ('user', 'assistant')`),
]);

export const supportTicketCategories = ["general", "billing", "technical", "account", "feature"] as const;
export type SupportTicketCategory = (typeof supportTicketCategories)[number];

export const supportTicketPriorities = ["low", "normal", "high", "urgent"] as const;
export type SupportTicketPriority = (typeof supportTicketPriorities)[number];

export const supportTicketStatuses = ["open", "in_progress", "waiting_user", "resolved", "closed"] as const;
export type SupportTicketStatus = (typeof supportTicketStatuses)[number];

export const supportTickets = pgTable("support_tickets", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticketNumber: varchar("ticket_number", { length: 24 }).notNull().unique(),
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  subject: varchar("subject", { length: 160 }).notNull(),
  category: varchar("category", { length: 32 }).$type<SupportTicketCategory>().notNull().default("general"),
  priority: varchar("priority", { length: 16 }).$type<SupportTicketPriority>().notNull().default("normal"),
  status: varchar("status", { length: 24 }).$type<SupportTicketStatus>().notNull().default("open"),
  assignedAdminId: uuid("assigned_admin_id").references(() => user.id, { onDelete: "set null" }),
  lastReplyRole: varchar("last_reply_role", { length: 16 }).$type<"user" | "admin">().notNull().default("user"),
  messageCount: integer("message_count").notNull().default(1),
  lastMessageAt: time("last_message_at").notNull().defaultNow(),
  resolvedAt: time("resolved_at"),
  closedAt: time("closed_at"),
  createdAt: createdAt(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (table) => [
  index("support_tickets_user_last_msg_idx").on(table.userId, table.lastMessageAt),
  index("support_tickets_status_priority_idx").on(table.status, table.priority, table.lastMessageAt),
  check("support_tickets_subject_check", sql`length(trim(${table.subject})) > 0`),
  check("support_tickets_category_check", sql`${table.category} IN ('general', 'billing', 'technical', 'account', 'feature')`),
  check("support_tickets_priority_check", sql`${table.priority} IN ('low', 'normal', 'high', 'urgent')`),
  check("support_tickets_status_check", sql`${table.status} IN ('open', 'in_progress', 'waiting_user', 'resolved', 'closed')`),
  check("support_tickets_last_reply_role_check", sql`${table.lastReplyRole} IN ('user', 'admin')`),
]);

export const supportTicketMessages = pgTable("support_ticket_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticketId: uuid("ticket_id").notNull().references(() => supportTickets.id, { onDelete: "cascade" }),
  authorUserId: uuid("author_user_id").references(() => user.id, { onDelete: "set null" }),
  authorRole: varchar("author_role", { length: 16 }).$type<"user" | "admin">().notNull(),
  body: text("body").notNull(),
  internalNote: boolean("internal_note").notNull().default(false),
  createdAt: createdAt(),
}, (table) => [
  index("support_ticket_messages_ticket_created_idx").on(table.ticketId, table.createdAt),
  check("support_ticket_messages_role_check", sql`${table.authorRole} IN ('user', 'admin')`),
  check("support_ticket_messages_body_check", sql`length(trim(${table.body})) > 0`),
  check("support_ticket_messages_internal_check", sql`NOT (${table.authorRole} = 'user' AND ${table.internalNote} = true)`),
]);

// ── Voice Profiles & Versions ──

export const voiceProfilePaces = ["slow", "normal", "fast"] as const;
export type VoiceProfilePace = (typeof voiceProfilePaces)[number];

export const voiceProfilePitches = ["low", "normal", "high"] as const;
export type VoiceProfilePitch = (typeof voiceProfilePitches)[number];

export const voiceProfiles = pgTable("voice_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  code: varchar("code", { length: 80 }).notNull(),
  activeVersionId: uuid("active_version_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("voice_profiles_universe_code_idx").on(table.universeId, table.code),
  index("voice_profiles_universe_created_idx").on(table.universeId, table.createdAt),
  check("voice_profiles_name_check", sql`length(trim(${table.name})) > 0 AND length(trim(${table.code})) > 0`),
]);

export const voiceProfileVersions = pgTable("voice_profile_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => voiceProfiles.id, { onDelete: "cascade" }),
  version: integer("version_no").notNull(),
  providerVoiceId: varchar("provider_voice_id", { length: 80 }).notNull(),
  language: varchar("language", { length: 35 }).notNull().default("en"),
  style: varchar("style", { length: 80 }).notNull().default("neutral"),
  pace: varchar("pace", { length: 32 }).$type<VoiceProfilePace>().notNull().default("normal"),
  pitch: varchar("pitch", { length: 32 }).$type<VoiceProfilePitch>().notNull().default("normal"),
  notes: text("notes").notNull().default(""),
  sampleAssetId: uuid("sample_asset_id").references((): AnyPgColumn => storedImages.id, { onDelete: "set null" }),
  approvedAt: time("approved_at"),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("voice_profile_versions_number_idx").on(table.profileId, table.version),
  check("voice_profile_versions_version_check", sql`${table.version} > 0`),
  check("voice_profile_versions_pace_check", sql`${table.pace} IN ('slow', 'normal', 'fast')`),
  check("voice_profile_versions_pitch_check", sql`${table.pitch} IN ('low', 'normal', 'high')`),
]);

// ── Async Export Queue ──

export const exportJobKinds = ["portable_pack", "assets_zip", "account_export"] as const;
export type ExportJobKind = (typeof exportJobKinds)[number];

export const exportJobStatuses = ["QUEUED", "PROCESSING", "COMPLETED", "FAILED", "EXPIRED"] as const;
export type ExportJobStatus = (typeof exportJobStatuses)[number];

export const exportJobs = pgTable("export_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  universeId: uuid("universe_id").references(() => universes.id, { onDelete: "set null" }),
  kind: varchar("kind", { length: 24 }).$type<ExportJobKind>().notNull(),
  status: varchar("status", { length: 16 }).$type<ExportJobStatus>().notNull().default("QUEUED"),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  spec: jsonb("spec").$type<Record<string, unknown>>().notNull().default({}),
  storageKey: varchar("storage_key", { length: 240 }),
  fileName: varchar("file_name", { length: 180 }),
  bytes: bigint("bytes", { mode: "number" }),
  sha256: varchar("sha256", { length: 64 }),
  attempts: integer("attempts").notNull().default(0),
  attemptToken: uuid("attempt_token"),
  errorCode: varchar("error_code", { length: 48 }),
  expiresAt: time("expires_at"),
  completedAt: time("completed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("export_jobs_owner_key").on(table.ownerUserId, table.idempotencyKey),
  index("export_jobs_owner_created_idx").on(table.ownerUserId, table.createdAt),
  index("export_jobs_status_created_idx").on(table.status, table.createdAt),
  check("export_jobs_kind_check", sql`${table.kind} IN ('portable_pack', 'assets_zip', 'account_export')`),
  check("export_jobs_status_check", sql`${table.status} IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED')`),
  check("export_jobs_attempts_check", sql`${table.attempts} >= 0`),
]);

// ── Asset Provenance Graph ──

export const assetDependencyRelations = [
  "reference_to_output",
  "video_to_tail_frame",
  "clip_to_render",
  "video_to_lipsync",
  "audio_to_lipsync",
] as const;
export type AssetDependencyRelation = (typeof assetDependencyRelations)[number];

export const assetDependencies = pgTable("asset_dependencies", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  sourceAssetId: uuid("source_asset_id").notNull().references(() => storedImages.id, { onDelete: "cascade" }),
  targetAssetId: uuid("target_asset_id").notNull().references(() => storedImages.id, { onDelete: "cascade" }),
  relation: varchar("relation", { length: 32 }).$type<AssetDependencyRelation>().notNull(),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("asset_dependencies_unique_idx").on(table.sourceAssetId, table.targetAssetId, table.relation),
  index("asset_dependencies_source_idx").on(table.sourceAssetId),
  index("asset_dependencies_target_idx").on(table.targetAssetId),
  index("asset_dependencies_universe_idx").on(table.universeId),
  check("asset_dependencies_distinct_check", sql`${table.sourceAssetId} <> ${table.targetAssetId}`),
  check("asset_dependencies_relation_check", sql`${table.relation} IN ('reference_to_output', 'video_to_tail_frame', 'clip_to_render', 'video_to_lipsync', 'audio_to_lipsync')`),
]);

// ── Phase 4: Creator TemplateLibrary ──

export const templateLibraryListingStatuses = ["PENDING_REVIEW", "APPROVED", "REJECTED", "UNPUBLISHED"] as const;
export type TemplateLibraryListingStatus = (typeof templateLibraryListingStatuses)[number];

export const communityTemplateListings = pgTable("community_template_listings", {
  id: uuid("id").primaryKey().defaultRandom(),
  creatorUserId: uuid("creator_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  templateId: uuid("template_id").notNull().unique().references(() => projectTemplates.id, { onDelete: "cascade" }),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  title: varchar("title", { length: 120 }).notNull(),
  summary: varchar("summary", { length: 1000 }).notNull().default(""),
  category: varchar("category", { length: 48 }).notNull().default("general"),
  genre: varchar("genre", { length: 80 }).notNull().default(""),

  status: varchar("status", { length: 24 }).$type<TemplateLibraryListingStatus>().notNull().default("PENDING_REVIEW"),
  moderationNote: varchar("moderation_note", { length: 500 }),
  reviewedBy: uuid("reviewed_by").references(() => user.id, { onDelete: "set null" }),
  reviewedAt: time("reviewed_at"),
  unlockCount: integer("unlock_count").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("community_template_listings_status_cat_idx").on(table.status, table.category, table.createdAt),
  index("community_template_listings_creator_idx").on(table.creatorUserId, table.createdAt),

  check("community_template_listings_status_check", sql`${table.status} IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'UNPUBLISHED')`),
  check("community_template_listings_title_check", sql`length(trim(${table.title})) > 0`),
  check("community_template_listings_slug_check", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
]);

export const communityTemplateUnlocks = pgTable("community_template_unlocks", {
  id: uuid("id").primaryKey().defaultRandom(),
  listingId: uuid("listing_id").notNull().references(() => communityTemplateListings.id, { onDelete: "cascade" }),
  memberUserId: uuid("member_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),

  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("community_template_unlocks_listing_member_idx").on(table.listingId, table.memberUserId),
  index("community_template_unlocks_member_idx").on(table.memberUserId, table.createdAt),
]);

// ── Phase 4: Organization / Team Workspaces ──

export const organizationMemberRoles = ["owner", "admin", "editor", "reviewer"] as const;
export type OrganizationMemberRole = (typeof organizationMemberRoles)[number];

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  slug: varchar("slug", { length: 64 }).notNull().unique(),
  description: text("description").notNull().default(""),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("organizations_owner_idx").on(table.ownerUserId, table.createdAt),
  check("organizations_name_check", sql`length(trim(${table.name})) > 0`),
  check("organizations_slug_check", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
]);

export const organizationMembers = pgTable("organization_members", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 16 }).$type<OrganizationMemberRole>().notNull(),
  invitedBy: uuid("invited_by").references(() => user.id, { onDelete: "set null" }),
  joinedAt: time("joined_at").notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.userId], name: "organization_members_pk" }),
  index("organization_members_user_idx").on(table.userId, table.organizationId),
  check("organization_members_role_check", sql`${table.role} IN ('owner', 'admin', 'editor', 'reviewer')`),
]);

export const organizationInvitations = pgTable("organization_invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 320 }).notNull(),
  role: varchar("role", { length: 16 }).$type<Exclude<OrganizationMemberRole, "owner">>().notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  invitedBy: uuid("invited_by").notNull().references(() => user.id),
  expiresAt: time("expires_at").notNull(),
  acceptedAt: time("accepted_at"),
  revokedAt: time("revoked_at"),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("organization_invitations_active_email").on(table.organizationId, table.email)
    .where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
  index("organization_invitations_org_idx").on(table.organizationId, table.createdAt),
  check("organization_invitations_role_check", sql`${table.role} IN ('admin', 'editor', 'reviewer')`),
  check("organization_invitations_expiry_check", sql`${table.expiresAt} > ${table.createdAt}`),
]);

// ── Multi-Provider AI Configuration, Encrypted Credential Pool & Spend Ledger ──

export type ProviderCredentialType = "api_key" | "gcp_service_account_json" | "gcp_wif_json";
export type ProviderBillingMode = "credit_pool" | "postpaid";
export type ProviderSpendStatus = "RESERVED" | "COMMITTED" | "RELEASED";

export type ProviderEndpointConfig = {
  // Vertex AI
  authMode?: "auto" | "db_pool" | "adc_env";
  projectId?: string;
  location?: string;
  videoLocation?: string;
  videoStorageUri?: string;
  // Alibaba Model Studio
  region?: string;
  endpointMode?: "dashscope_intl" | "workspace_maas";
  workspaceId?: string;
  // ElevenLabs
  dataResidency?: "global" | "eu" | "in";
  webhookEnabled?: boolean;
  // NexaBot
  nexabotPlanMode?: "auto" | "credits" | "api_unlimited" | "muse_api_unlimited";
};

export type ProviderCredentialMetadata = {
  authType?: "service_account" | "external_account";
  projectId?: string;
  clientEmailMasked?: string;
  privateKeyIdPrefix?: string;
  region?: string;
  nexabotRegularCredit?: number;
  nexabotPremiumCredit?: number;
  nexabotMuseApiUnlimitedActive?: boolean;
  nexabotMuseApiParallel?: number;
};

export const aiProviderConfigs = pgTable("ai_provider_configs", {
  provider: varchar("provider", { length: 24 }).$type<ActiveAiProvider>().primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  billingMode: varchar("billing_mode", { length: 24 }).$type<ProviderBillingMode>().notNull(),
  region: varchar("region", { length: 64 }).notNull().default("global"),
  endpointConfig: jsonb("endpoint_config").$type<ProviderEndpointConfig>().notNull().default({}),
  maxJobMicroUsd: bigint("max_job_micro_usd", { mode: "number" }),
  dailyBudgetMicroUsd: bigint("daily_budget_micro_usd", { mode: "number" }),
  monthlyBudgetMicroUsd: bigint("monthly_budget_micro_usd", { mode: "number" }),
  lastHealthStatus: varchar("last_health_status", { length: 24 }),
  lastHealthCheckedAt: time("last_health_checked_at"),
  lastHealthError: text("last_health_error"),
  updatedBy: uuid("updated_by").references(() => user.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
}, (table) => [
  check("ai_provider_configs_provider_check", sql`${table.provider} IN ('elevenlabs', 'vertex', 'alibaba', 'nexabot')`),
  check("ai_provider_configs_billing_check", sql`${table.billingMode} IN ('credit_pool', 'postpaid')`),
  check(
    "ai_provider_configs_budget_check",
    sql`(${table.maxJobMicroUsd} IS NULL OR ${table.maxJobMicroUsd} > 0) AND (${table.dailyBudgetMicroUsd} IS NULL OR ${table.dailyBudgetMicroUsd} > 0) AND (${table.monthlyBudgetMicroUsd} IS NULL OR ${table.monthlyBudgetMicroUsd} > 0)`,
  ),
]);

export const providerApiKeys = pgTable("provider_api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: varchar("provider", { length: 24 }).$type<ActiveAiProvider>().notNull(),
  credentialType: varchar("credential_type", { length: 32 }).$type<ProviderCredentialType>().notNull().default("api_key"),
  label: varchar("label", { length: 80 }).notNull(),
  keyPrefix: varchar("key_prefix", { length: 64 }).notNull(),
  encryptedKey: text("encrypted_key").notNull(),
  credentialMetadata: jsonb("credential_metadata").$type<ProviderCredentialMetadata>().notNull().default({}),
  priority: integer("priority").notNull().default(10),
  enabled: boolean("enabled").notNull().default(true),
  isActivePointer: boolean("is_active_pointer").notNull().default(false),
  cooldownUntil: time("cooldown_until"),
  lastErrorCode: varchar("last_error_code", { length: 48 }),
  lastErrorMessage: text("last_error_message"),
  lastErrorAt: time("last_error_at"),
  consecutiveErrors: integer("consecutive_errors").notNull().default(0),
  lastUsedAt: time("last_used_at"),
  cachedRemainingCredits: bigint("cached_remaining_credits", { mode: "number" }),
  cachedCreditLimit: bigint("cached_credit_limit", { mode: "number" }),
  cachedCharacterCount: bigint("cached_character_count", { mode: "number" }),
  cachedTier: varchar("cached_tier", { length: 48 }),
  cachedNextResetAt: time("cached_next_reset_at"),
  creditsCheckedAt: time("credits_checked_at"),
  createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("provider_api_keys_priority_idx").on(table.provider, table.enabled, table.priority, table.createdAt),
  uniqueIndex("provider_api_keys_single_active_idx").on(table.provider).where(sql`${table.isActivePointer} = true`),
  check("provider_api_keys_provider_check", sql`${table.provider} IN ('elevenlabs', 'vertex', 'alibaba', 'nexabot')`),
  check("provider_api_keys_type_check", sql`${table.credentialType} IN ('api_key', 'gcp_service_account_json', 'gcp_wif_json')`),
  check("provider_api_keys_priority_check", sql`${table.priority} >= 0`),
  check("provider_api_keys_errors_check", sql`${table.consecutiveErrors} >= 0`),
  check("provider_api_keys_active_enabled_check", sql`NOT (${table.isActivePointer} AND NOT ${table.enabled})`),
]);

export const aiProviderSpendLedger = pgTable("ai_provider_spend_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: varchar("provider", { length: 24 }).$type<ModelProvider>().notNull(),
  jobId: uuid("job_id").references(() => generationJobs.id, { onDelete: "set null" }),
  ownerUserId: uuid("owner_user_id").references(() => user.id, { onDelete: "set null" }),
  feature: varchar("feature", { length: 32 }).notNull(),
  modelCode: varchar("model_code", { length: 40 }).notNull(),
  modelVersion: integer("model_version").notNull().default(1),
  status: varchar("status", { length: 16 }).$type<ProviderSpendStatus>().notNull().default("RESERVED"),
  estimatedMicroUsd: bigint("estimated_micro_usd", { mode: "number" }).notNull(),
  actualMicroUsd: bigint("actual_micro_usd", { mode: "number" }),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  createdAt: createdAt(),
  settledAt: time("settled_at"),
}, (table) => [
  index("ai_provider_spend_provider_created_idx").on(table.provider, table.createdAt),
  index("ai_provider_spend_job_idx").on(table.jobId),
  index("ai_provider_spend_active_idx").on(table.provider, table.status, table.createdAt)
    .where(sql`${table.status} IN ('RESERVED', 'COMMITTED')`),
  check("ai_provider_spend_provider_check", sql`${table.provider} IN ('elevenlabs', 'vertex', 'alibaba', 'nexabot', 'mock')`),
  check("ai_provider_spend_status_check", sql`${table.status} IN ('RESERVED', 'COMMITTED', 'RELEASED')`),
  check(
    "ai_provider_spend_amounts_check",
    sql`${table.estimatedMicroUsd} >= 0 AND (${table.actualMicroUsd} IS NULL OR ${table.actualMicroUsd} >= 0)`,
  ),
]);

export type AiProviderLogMode = "live" | "mock";
export type AiProviderLogCategory = "media" | "llm" | "audio_tool" | "health_check";
export type AiProviderLogStatus = "SUCCESS" | "ERROR" | "TIMEOUT" | "BLOCKED";
export type AiProviderLogMetadata = {
  region?: string;
  authSource?: "db_pool" | "adc_env" | "mock";
  asyncMode?: boolean;
  submitLatencyMs?: number;
  pollDurationMs?: number;
  pollCount?: number;
  downloadLatencyMs?: number;
  outputBytes?: number;
  outputMime?: string;
  outputKind?: "direct_file" | "url" | "async_submitted" | "text" | "transcript" | "voice" | "health";
  attemptNumber?: number;
  resolution?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  referenceCount?: number;
  messageCount?: number;
  jsonMode?: boolean;
  wordCount?: number;
  tier?: string;
  remainingCredits?: number;
  baseUrl?: string;
  failoverErrors?: string[];
  processSource?: "web" | "worker";
  [key: string]: string | number | boolean | string[] | null | undefined;
};

export const aiProviderLogs = pgTable("ai_provider_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: varchar("provider", { length: 24 }).$type<ModelProvider>().notNull(),
  providerMode: varchar("provider_mode", { length: 8 }).$type<AiProviderLogMode>().notNull(),
  category: varchar("category", { length: 24 }).$type<AiProviderLogCategory>().notNull(),
  operation: varchar("operation", { length: 48 }).notNull(),
  feature: varchar("feature", { length: 48 }).notNull().default("general"),
  modelCode: varchar("model_code", { length: 48 }),
  providerModelId: varchar("provider_model_id", { length: 80 }),
  endpoint: varchar("endpoint", { length: 160 }),
  status: varchar("status", { length: 16 }).$type<AiProviderLogStatus>().notNull(),
  httpStatus: integer("http_status"),
  responseTimeMs: integer("response_time_ms").notNull(),
  startedAt: time("started_at").notNull(),
  completedAt: time("completed_at").notNull(),
  providerKeyId: uuid("provider_key_id").references(() => providerApiKeys.id, { onDelete: "set null" }),
  keyLabelSnapshot: varchar("key_label_snapshot", { length: 80 }),
  keyPrefixSnapshot: varchar("key_prefix_snapshot", { length: 64 }),
  failoverAttempts: integer("failover_attempts").notNull().default(0),
  jobId: uuid("job_id").references(() => generationJobs.id, { onDelete: "set null" }),
  ownerUserId: uuid("owner_user_id").references(() => user.id, { onDelete: "set null" }),
  providerRequestId: varchar("provider_request_id", { length: 160 }),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  cachedTokens: integer("cached_tokens"),
  estimatedCostMicroUsd: bigint("estimated_cost_micro_usd", { mode: "number" }),
  actualCostMicroUsd: bigint("actual_cost_micro_usd", { mode: "number" }),
  errorCode: varchar("error_code", { length: 64 }),
  errorCategory: varchar("error_category", { length: 32 }),
  errorMessage: text("error_message"),
  metadata: jsonb("metadata").$type<AiProviderLogMetadata>().notNull().default({}),
  createdAt: createdAt(),
}, (table) => [
  index("ai_provider_logs_created_idx").on(table.createdAt, table.id),
  index("ai_provider_logs_provider_created_idx").on(table.provider, table.createdAt),
  index("ai_provider_logs_status_created_idx").on(table.status, table.createdAt),
  index("ai_provider_logs_mode_created_idx").on(table.providerMode, table.createdAt),
  index("ai_provider_logs_category_created_idx").on(table.category, table.createdAt),
  index("ai_provider_logs_job_idx").on(table.jobId),
  index("ai_provider_logs_key_idx").on(table.providerKeyId, table.createdAt),
  check("ai_provider_logs_provider_check", sql`${table.provider} IN ('elevenlabs', 'vertex', 'alibaba', 'nexabot', 'mock')`),
  check("ai_provider_logs_mode_check", sql`${table.providerMode} IN ('live', 'mock')`),
  check("ai_provider_logs_category_check", sql`${table.category} IN ('media', 'llm', 'audio_tool', 'health_check')`),
  check("ai_provider_logs_status_check", sql`${table.status} IN ('SUCCESS', 'ERROR', 'TIMEOUT', 'BLOCKED')`),
  check("ai_provider_logs_timing_check", sql`${table.responseTimeMs} >= 0 AND ${table.failoverAttempts} >= 0`),
  check(
    "ai_provider_logs_metrics_check",
    sql`(${table.inputTokens} IS NULL OR ${table.inputTokens} >= 0) AND (${table.outputTokens} IS NULL OR ${table.outputTokens} >= 0) AND (${table.cachedTokens} IS NULL OR ${table.cachedTokens} >= 0) AND (${table.estimatedCostMicroUsd} IS NULL OR ${table.estimatedCostMicroUsd} >= 0) AND (${table.actualCostMicroUsd} IS NULL OR ${table.actualCostMicroUsd} >= 0)`,
  ),
]);

// ── Dynamic Credit Top-Up Packs ──

export const creditTopupPacks = pgTable("credit_topup_packs", {
  code: varchar("code", { length: 24 }).primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  credits: integer("credits").notNull(),
  priceCents: integer("price_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(10),
  dodoProductIdTest: varchar("dodo_product_id_test", { length: 80 }),
  dodoProductIdLive: varchar("dodo_product_id_live", { length: 80 }),
  updatedBy: uuid("updated_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  check("credit_topup_packs_positive_check", sql`${table.credits} > 0 AND ${table.priceCents} > 0`),
]);

// ── Admin Scheduled Bonus Credit Resets (Replenish to 100% Plan Quota) ──

export const creditResetScheduleTypes = ["once", "recurring_weekly", "recurring_monthly"] as const;
export type CreditResetScheduleType = (typeof creditResetScheduleTypes)[number];

export const creditResetSchedules = pgTable("credit_reset_schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description").notNull().default(""),
  scheduleType: varchar("schedule_type", { length: 24 }).$type<CreditResetScheduleType>().notNull().default("once"),
  nextRunAt: time("next_run_at"),
  dayOfMonth: integer("day_of_month"),
  dayOfWeek: integer("day_of_week"),
  hourJakarta: integer("hour_jakarta").notNull().default(0),
  minuteJakarta: integer("minute_jakarta").notNull().default(0),
  targetPlanCodes: jsonb("target_plan_codes").$type<string[] | null>(),
  expiryDays: integer("expiry_days").notNull().default(30),
  sendEmailNotice: boolean("send_email_notice").notNull().default(false),
  active: boolean("active").notNull().default(true),
  lastRunAt: time("last_run_at"),
  createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("credit_reset_schedules_due_idx").on(table.active, table.nextRunAt),
  check("credit_reset_schedules_type_check", sql`${table.scheduleType} IN ('once', 'recurring_weekly', 'recurring_monthly')`),
  check("credit_reset_schedules_time_check", sql`${table.hourJakarta} BETWEEN 0 AND 23 AND ${table.minuteJakarta} BETWEEN 0 AND 59 AND ${table.expiryDays} BETWEEN 1 AND 365`),
]);

export const creditResetRuns = pgTable("credit_reset_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  scheduleId: uuid("schedule_id").notNull().references(() => creditResetSchedules.id, { onDelete: "cascade" }),
  runKey: varchar("run_key", { length: 128 }).notNull().unique(),
  triggeredBy: uuid("triggered_by").references(() => user.id, { onDelete: "set null" }),
  status: varchar("status", { length: 20 }).notNull().default("RUNNING"),
  eligibleUsers: integer("eligible_users").notNull().default(0),
  replenishedUsers: integer("replenished_users").notNull().default(0),
  totalCreditsGranted: integer("total_credits_granted").notNull().default(0),
  breakdownByPlan: jsonb("breakdown_by_plan").$type<Record<string, { users: number; credits: number }>>().notNull().default({}),
  errorMessage: text("error_message"),
  startedAt: time("started_at").notNull().defaultNow(),
  completedAt: time("completed_at"),
}, (table) => [
  index("credit_reset_runs_schedule_idx").on(table.scheduleId, table.startedAt),
  check("credit_reset_runs_status_check", sql`${table.status} IN ('RUNNING', 'COMPLETED', 'FAILED')`),
]);

// ── Enhanced Onboarding Survey Responses (Marketing & Attribution) ──

export const onboardingDiscoverySources = [
  "youtube",
  "tiktok",
  "instagram",
  "twitter_x",
  "google_search",
  "friend_referral",
  "ai_community",
  "blog_article",
  "product_hunt",
  "other",
] as const;
export type OnboardingDiscoverySource = (typeof onboardingDiscoverySources)[number];

export const onboardingCreatorRoles = [
  "solo_creator",
  "filmmaker",
  "marketer_ads",
  "writer_novelist",
  "game_dev",
  "agency_studio",
  "educator_student",
  "hobbyist",
] as const;
export type OnboardingCreatorRole = (typeof onboardingCreatorRoles)[number];

export const onboardingExperienceLevels = ["beginner", "intermediate", "pro"] as const;
export type OnboardingExperienceLevel = (typeof onboardingExperienceLevels)[number];

export const onboardingPrimaryFormats = [
  "vertical_shorts",
  "youtube_landscape",
  "social_ads",
  "comic_storyboard",
  "podcast_audio",
] as const;
export type OnboardingPrimaryFormat = (typeof onboardingPrimaryFormats)[number];

export const onboardingTeamSizes = ["solo", "small_2_5", "team_6_plus"] as const;
export type OnboardingTeamSize = (typeof onboardingTeamSizes)[number];

export const userOnboardingResponses = pgTable("user_onboarding_responses", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => user.id, { onDelete: "cascade" }),
  discoverySource: varchar("discovery_source", { length: 32 }).$type<OnboardingDiscoverySource>().notNull(),
  discoveryDetail: varchar("discovery_detail", { length: 240 }).notNull().default(""),
  creatorRole: varchar("creator_role", { length: 32 }).$type<OnboardingCreatorRole>().notNull(),
  experienceLevel: varchar("experience_level", { length: 24 }).$type<OnboardingExperienceLevel>().notNull().default("beginner"),
  primaryGoal: varchar("primary_goal", { length: 32 }).$type<OnboardingGoal>().notNull(),
  primaryFormat: varchar("primary_format", { length: 32 }).$type<OnboardingPrimaryFormat>().notNull().default("vertical_shorts"),
  teamSize: varchar("team_size", { length: 24 }).$type<OnboardingTeamSize>().notNull().default("solo"),
  uiLocale: varchar("ui_locale", { length: 8 }).notNull().default("en"),
  storyLanguage: varchar("story_language", { length: 35 }).notNull().default("en"),
  starterAction: varchar("starter_action", { length: 24 }).notNull().default("sample"),
  completedAt: time("completed_at").notNull().defaultNow(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("user_onboarding_responses_source_idx").on(table.discoverySource, table.completedAt),
  index("user_onboarding_responses_role_idx").on(table.creatorRole, table.completedAt),
]);

// ── Higgsfield-Style Fast-Paced Trailer / Commercial Ad Generations ──

export const trailerPresets = [
  "higgsfield_hype",
  "viral_social_reel",
  "cinematic_teaser",
  "product_promo_ad",
] as const;
export type TrailerPreset = (typeof trailerPresets)[number];

export const trailerModes = ["remix_existing", "generate_fresh"] as const;
export type TrailerMode = (typeof trailerModes)[number];

export const trailerGenerations = pgTable("trailer_generations", {
  id: uuid("id").primaryKey().defaultRandom(),
  universeId: uuid("universe_id").notNull().references(() => universes.id, { onDelete: "cascade" }),
  storyId: uuid("story_id").references(() => stories.id, { onDelete: "set null" }),
  ownerUserId: uuid("owner_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 120 }).notNull(),
  preset: varchar("preset", { length: 32 }).$type<TrailerPreset>().notNull(),
  mode: varchar("mode", { length: 24 }).$type<TrailerMode>().notNull().default("remix_existing"),
  aspectRatio: varchar("aspect_ratio", { length: 12 }).notNull().default("9:16"),
  targetDurationSec: integer("target_duration_sec").notNull().default(15),
  hookHeadline: varchar("hook_headline", { length: 160 }).notNull().default(""),
  ctaText: varchar("cta_text", { length: 160 }).notNull().default(""),
  beatSheet: jsonb("beat_sheet").$type<Array<{
    index: number;
    durationMs: number;
    headline: string;
    visualPrompt: string;
    cameraAngle: string;
    motion: string;
    sfxCue: string;
    assetId?: string | null;
  }>>().notNull().default([]),
  createdAt: createdAt(),
}, (table) => [
  index("trailer_generations_universe_idx").on(table.universeId, table.createdAt),
  check("trailer_generations_duration_check", sql`${table.targetDurationSec} BETWEEN 10 AND 60`),
]);
