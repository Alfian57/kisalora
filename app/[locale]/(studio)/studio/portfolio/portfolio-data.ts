import { z } from "zod";
import type messages from "@/messages/en.json";
import { requestError } from "../studio-actions";

export const profileShape = z.object({
  slug: z.string(),
  displayName: z.string(),
  bio: z.string(),
  isPublic: z.boolean(),
  avatarUrl: z.string().nullable().optional(),
});
export const entryShape = z.object({ title: z.string(), preview: z.string(), published: z.boolean() });
export type Profile = z.infer<typeof profileShape>;
export type Entry = z.infer<typeof entryShape>;
export type PortfolioCopy = typeof messages.portfolio;

export async function savePortfolio<T>(url: string, method: "POST" | "PATCH" | "DELETE", schema: z.ZodType<T>,
  copy: PortfolioCopy, body?: Profile | Entry): Promise<{ data: T } | { error: string }> {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.ok) return z.object({ data: schema }).parse(await response.json());
    const code = await requestError(response);
    if (code === "PORTFOLIO_SLUG_TAKEN") return { error: copy.slugTaken };
    if (code === "PORTFOLIO_PROFILE_REQUIRED") return { error: copy.profileRequired };
    if (code === "PORTFOLIO_PRIVATE") return { error: copy.profilePrivate };
  } catch {
    return { error: copy.failed };
  }
  return { error: copy.failed };
}
