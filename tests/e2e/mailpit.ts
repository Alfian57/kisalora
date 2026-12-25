import { z } from "zod";

const base = process.env.KISALORA_E2E_MAILPIT_URL ?? "http://127.0.0.1:18025";
const search = z.object({ messages: z.array(z.object({ ID: z.string() })) });
const message = z.object({ Text: z.string() });

async function latestMessageText(email: string): Promise<string> {
  const url = new URL("/api/v1/search", base);
  url.searchParams.set("query", "to:" + email);
  const list = search.parse(await (await fetch(url)).json());
  const latest = list.messages[0];
  if (!latest) return "";
  const body = message.parse(await (await fetch(new URL("/api/v1/message/" + latest.ID, base))).json());
  return body.Text;
}

export async function verificationCode(email: string) {
  const text = await latestMessageText(email);
  return text.match(/^\d{6}\s*$/m)?.[0].trim() ?? "";
}

export async function passwordResetLink(email: string) {
  const text = await latestMessageText(email);
  const match = text.match(/https?:\/\/[^\s"'<>]+reset-password[^\s"'<>]*/i);
  return match?.[0] ?? "";
}
