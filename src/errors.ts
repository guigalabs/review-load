/** An error whose message is safe to show the caller. Anything else becomes a plain 500. */
export class ServiceError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 422 | 502 | 503,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message)
  }
}
