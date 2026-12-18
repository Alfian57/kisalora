export const authFlows = [
  "sign-in", "sign-up", "verify-email", "forgot-password", "reset-password",
] as const;

export type AuthFlow = (typeof authFlows)[number];

export function isAuthFlow(flow: string): flow is AuthFlow {
  return authFlows.some((value) => value === flow);
}
