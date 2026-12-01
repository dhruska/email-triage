import { gmail } from '@googleapis/gmail';
import type { OAuth2Client } from 'google-auth-library';
import { gmailError } from './google-errors.js';

/*
 * The only module that talks to the Gmail API. It exposes only what the app needs. The app never
 * sends, trashes or deletes mail: don't add messages.send, drafts, trash, delete or batchDelete
 * here or anywhere else. src/repo-guards.test.ts checks this. See CLAUDE.md.
 */

export interface InboxMessage {
  id: string;
  subject: string;
  receivedAt: Date;
}

export function createGmailClient(auth: OAuth2Client) {
  // Retries and rate limiting arrive with sync in Milestone 2.
  const api = gmail({ version: 'v1', auth, retry: false });

  return {
    /** The newest messages in the inbox, newest first, with only their Subject header. */
    async newestInboxMessages(count = 10): Promise<InboxMessage[]> {
      try {
        const list = await api.users.messages.list({
          userId: 'me',
          labelIds: ['INBOX'],
          maxResults: count,
        });
        const ids = (list.data.messages ?? []).flatMap((message) => message.id ?? []);
        const messages = await Promise.all(
          ids.map((id) =>
            api.users.messages.get({
              userId: 'me',
              id,
              format: 'metadata',
              metadataHeaders: ['Subject'],
            }),
          ),
        );
        return messages
          .map(({ data }) => {
            const header = data.payload?.headers?.find((h) => h.name?.toLowerCase() === 'subject');
            return {
              id: data.id ?? '',
              subject: header?.value?.trim() || '(no subject)',
              receivedAt: new Date(Number(data.internalDate ?? 0)),
            };
          })
          .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
      } catch (error) {
        throw gmailError(error);
      }
    },
  };
}
