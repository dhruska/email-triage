/**
 * Errors thrown with a status code are sent to the client as that status and message, plus an
 * optional code the client can act on.
 */
export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
