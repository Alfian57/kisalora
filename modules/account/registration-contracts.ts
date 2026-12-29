import { z } from "zod";

const domain = z.string().trim().toLowerCase().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
export const registrationPolicySchema = z.strictObject({
  blockDisposableEmails: z.boolean(),
  allowedDomains: z.array(domain).max(200).transform((entries) => [...new Set(entries)].sort()),
});
export type RegistrationPolicy = z.infer<typeof registrationPolicySchema>;
export const defaultRegistrationPolicy: RegistrationPolicy = { blockDisposableEmails: true, allowedDomains: [] };
