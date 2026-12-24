import "server-only";
import { getDatabase } from "@/db/client";
import { seedWelcomeSampleProject } from "./sample-seed";

const inFlight = new Map<string, Promise<string | null>>();

export async function ensureWelcomeSampleProject(ownerId: string, locale: string): Promise<string | null> {
  const existing = inFlight.get(ownerId);
  if (existing) return existing;

  const task = seedWelcomeSampleProject(getDatabase(), ownerId, locale).finally(() => {
    inFlight.delete(ownerId);
  });
  inFlight.set(ownerId, task);
  return task;
}
