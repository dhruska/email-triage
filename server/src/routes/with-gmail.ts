import { UserError } from '../cli.js';
import type { GmailClient } from '../gmail/api.js';
import { RECONNECT_CODES, type LazyGmail } from '../gmail/connection.js';
import { HttpError } from './http-error.js';

/** Runs a Gmail call for a route, turning problems such as an expired sign-in into a clear 503. */
export async function withGmail<T>(
  gmail: LazyGmail,
  work: (client: GmailClient) => Promise<T>,
): Promise<T> {
  try {
    return await work(await gmail.get());
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    if (error.code && RECONNECT_CODES.has(error.code)) gmail.reset();
    throw new HttpError(503, error.message, error.code ?? 'GMAIL');
  }
}
