import { z } from "zod";
import {
  supportTicketCategories,
  supportTicketPriorities,
  supportTicketStatuses,
  type SupportTicketCategory,
  type SupportTicketPriority,
  type SupportTicketStatus,
} from "@/db/schema";

export {
  supportTicketCategories,
  supportTicketPriorities,
  supportTicketStatuses,
  type SupportTicketCategory,
  type SupportTicketPriority,
  type SupportTicketStatus,
};

export const createTicketSchema = z.strictObject({
  subject: z.string().trim().min(4).max(160),
  category: z.enum(supportTicketCategories).default("general"),
  priority: z.enum(supportTicketPriorities).default("normal"),
  body: z.string().trim().min(10).max(4000),
});

export const userReplyTicketSchema = z.strictObject({
  body: z.string().trim().min(2).max(4000),
});

export const userUpdateTicketSchema = z.strictObject({
  action: z.enum(["close", "reopen"]),
});

export const userTicketFilterSchema = z.object({
  status: z.enum(["all", ...supportTicketStatuses]).default("all"),
  q: z.string().trim().max(120).optional(),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

export const adminTicketFilterSchema = z.object({
  status: z.enum(["all", "active", ...supportTicketStatuses]).default("all"),
  priority: z.enum(["all", ...supportTicketPriorities]).default("all"),
  category: z.enum(["all", ...supportTicketCategories]).default("all"),
  q: z.string().trim().max(120).optional(),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const adminUpdateTicketSchema = z.strictObject({
  status: z.enum(supportTicketStatuses).optional(),
  priority: z.enum(supportTicketPriorities).optional(),
  assign: z.enum(["me", "unassign"]).optional(),
  lockReopen: z.boolean().optional(),
}).refine(
  (data) =>
    data.status !== undefined
    || data.priority !== undefined
    || data.assign !== undefined
    || data.lockReopen !== undefined,
  { message: "At least one update field is required." },
);

export const adminReplyTicketSchema = z.strictObject({
  body: z.string().trim().min(2).max(4000),
  internalNote: z.boolean().default(false),
  nextStatus: z.enum(supportTicketStatuses).optional(),
});

export type TicketMessageDto = {
  id: string;
  authorRole: "user" | "admin";
  authorName: string | null;
  body: string;
  internalNote: boolean;
  createdAt: string;
};

export type UserTicketSummary = {
  id: string;
  ticketNumber: string;
  subject: string;
  category: SupportTicketCategory;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  lastReplyRole: "user" | "admin";
  messageCount: number;
  lastMessageAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
};

export type UserTicketDetail = UserTicketSummary & {
  messages: TicketMessageDto[];
  canReopen?: boolean;
  reopenBlockedReason?: "locked_by_admin" | "window_expired" | null;
};

export type AdminTicketSummary = UserTicketSummary & {
  userId: string;
  userName: string | null;
  userEmail: string | null;
  assignedAdminId: string | null;
  assignedAdminName: string | null;
};

export type AdminTicketDetail = AdminTicketSummary & {
  messages: TicketMessageDto[];
  lockedByAdmin?: boolean;
};

export type AdminTicketMetrics = {
  total: number;
  open: number;
  inProgress: number;
  waitingUser: number;
  resolved: number;
  closed: number;
  urgentActive: number;
};
