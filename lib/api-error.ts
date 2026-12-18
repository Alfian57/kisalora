export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly messageKey: string,
    readonly retryAfter?: number,
  ) {
    super(code);
  }
}
