import { z } from "zod";

export const tourIds = ["studio", "project"] as const;
export type TourId = (typeof tourIds)[number];

export const tourStatuses = ["completed", "skipped"] as const;
export type TourStatus = (typeof tourStatuses)[number];

export type TourEntry = {
  status: TourStatus;
  updatedAt: string;
};

export type UserTourState = Partial<Record<TourId, TourEntry>>;

export const tourUpdateInput = z.strictObject({
  tourId: z.enum(tourIds),
  action: z.enum(["completed", "skipped", "reset"]),
});

export type TourUpdateInput = z.infer<typeof tourUpdateInput>;
