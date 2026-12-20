import { z } from "zod";

const base = process.env.KISALORA_E2E_MAILPIT_URL ?? "http://127.0.0.1:18025";
const search = z.object({ messages: z.array(z.object({ ID: z.string() })) });
const message = z.object({ Text: z.string() });

export async function verificationCode(email: string) {
  const url = new URL("/api/v1/search", base);
  url.searchParams.set("query", "to:" + email);
  const list = search.parse(await (await fetch(url)).json());
  const latest = list.messages[0];
  if (!latest) return "";
  const body = message.parse(await (await fetch(new URL("/api/v1/message/" + latest.ID, base))).json());
  return body.Text.match(/^\d{6}\s*$/m)?.[0].trim() ?? "";
}
