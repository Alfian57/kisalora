import "server-only";
import { getDatabase } from "@/db/client";
import { seedWelcomeSampleProject } from "./sample-seed";

export async function ensureWelcomeSampleProject(ownerId: string, locale: string): Promise<string | null> {
  return seedWelcomeSampleProject(getDatabase(), ownerId, locale);
}
