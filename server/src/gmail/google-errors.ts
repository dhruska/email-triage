import { UserError } from '../cli.js';
import { SETUP_DOC } from '../paths.js';

/** Google no longer accepts the saved sign-in, so the person has to sign in again. */
export class SignInExpiredError extends UserError {
  override name = 'SignInExpiredError';
  constructor() {
    super(
      'Google no longer accepts the saved Gmail sign-in. Access may have been removed, or the ' +
        'Google Cloud project is in Testing status, where sign-ins expire after 7 days ' +
        `(see ${SETUP_DOC}).\nSign in again: npm run gmail:sign-in`,
      'SIGN_IN_EXPIRED',
    );
  }
}

interface GoogleErrorShape {
  code?: unknown;
  status?: unknown;
  response?: { status?: number; data?: unknown };
}

export interface GoogleErrorDetails {
  /** The HTTP status, or undefined when Google couldn't be reached. */
  status?: number;
  /** An OAuth error code from the token endpoint, such as invalid_grant. */
  oauthError?: string;
  /** Reasons from a Google API error, such as accessNotConfigured or SERVICE_DISABLED. */
  reasons: string[];
}

/** Pulls the useful parts out of an error from Google's libraries, without any request details. */
export function googleErrorDetails(error: unknown): GoogleErrorDetails {
  const shape = (error ?? {}) as GoogleErrorShape;
  const status = shape.response?.status;
  const data = (shape.response?.data ?? {}) as Record<string, unknown>;
  const reasons: string[] = [];
  let oauthError: string | undefined;

  if (typeof data.error === 'string') {
    oauthError = data.error;
  } else if (data.error && typeof data.error === 'object') {
    const apiError = data.error as {
      status?: unknown;
      errors?: Array<{ reason?: unknown }>;
      details?: Array<{ reason?: unknown }>;
    };
    for (const item of [...(apiError.errors ?? []), ...(apiError.details ?? [])]) {
      if (typeof item?.reason === 'string') reasons.push(item.reason);
    }
    if (typeof apiError.status === 'string') reasons.push(apiError.status);
  }
  return { status, oauthError, reasons };
}

/** Turns an error from a Gmail call, or the token refresh before it, into a message to act on. */
export function gmailError(error: unknown): Error {
  if (error instanceof UserError) return error;
  const { status, oauthError, reasons } = googleErrorDetails(error);
  const has = (...names: string[]) => names.some((name) => reasons.includes(name));

  if (status === undefined) {
    return new UserError(
      'Couldn’t reach Google. Check the internet connection and try again.',
      'OFFLINE',
    );
  }
  if (oauthError === 'invalid_grant') return new SignInExpiredError();
  if (oauthError === 'invalid_client' || oauthError === 'unauthorized_client') {
    return new UserError(
      'Google didn’t accept the OAuth client for the saved sign-in. If client_secret.json was ' +
        'replaced, sign in again: npm run gmail:sign-in',
    );
  }
  if (has('accessNotConfigured', 'SERVICE_DISABLED')) {
    return new UserError(
      `The Gmail API isn’t enabled for your Google Cloud project. See step 2 of ${SETUP_DOC}.`,
      'GMAIL_API_DISABLED',
    );
  }
  if (has('insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) {
    return new UserError(
      'The saved sign-in doesn’t include Gmail access. Sign in again and allow Gmail access on ' +
        'Google’s consent screen: npm run gmail:sign-in',
      'NO_GMAIL_ACCESS',
    );
  }
  if (isRateLimit({ status, oauthError, reasons })) {
    return new UserError('Gmail’s rate limit was reached. Try again in a minute.', 'RATE_LIMITED');
  }
  if (status === 401) return new SignInExpiredError();
  return new UserError(`Gmail returned an error (${status}). Try again later.`);
}

/** Gmail reports going over a rate limit as 403 "User rate limit exceeded", and sometimes as 429. */
export function isRateLimit({ status, reasons }: GoogleErrorDetails): boolean {
  return (
    status === 429 ||
    reasons.some((reason) =>
      ['rateLimitExceeded', 'userRateLimitExceeded', 'RESOURCE_EXHAUSTED'].includes(reason),
    )
  );
}

/** Errors worth trying again after a pause: rate limits, Google's own server errors, and outages. */
export function isRetryable(error: unknown): boolean {
  const details = googleErrorDetails(error);
  if (details.status === undefined) return true;
  return isRateLimit(details) || [500, 502, 503, 504].includes(details.status);
}

/** Seconds from a Retry-After header, if Google sent one. */
export function retryAfterSeconds(error: unknown): number | undefined {
  const headers = (error as { response?: { headers?: unknown } })?.response?.headers;
  let value: unknown;
  if (headers && typeof (headers as Headers).get === 'function') {
    value = (headers as Headers).get('retry-after');
  } else if (headers && typeof headers === 'object') {
    value = (headers as Record<string, unknown>)['retry-after'];
  }
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}
