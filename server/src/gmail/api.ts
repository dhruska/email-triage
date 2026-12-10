import { gmail, type gmail_v1 } from '@googleapis/gmail';
import type { OAuth2Client } from 'google-auth-library';
import { readContent, type MessageContent } from './content.js';
import { googleErrorDetails, gmailError } from './google-errors.js';
import { decodeSnippet, parseAddress } from './headers.js';
import { noLimit, QUOTA_COST, type RateLimiter } from './rate-limiter.js';
import { withRetry, type RetryOptions } from './retry.js';

/*
 * The only module that talks to the Gmail API. It exposes only what the app needs. The app never
 * sends, trashes or deletes mail: don't add messages.send, drafts, trash, delete or batchDelete
 * here or anywhere else. Label changes are limited to the labels below, so mail can't be moved to
 * Trash or Spam by changing its labels either. src/repo-guards.test.ts checks this. See CLAUDE.md.
 */

/** The only labels the app may add or remove: INBOX to archive or undo, UNREAD to mark read. */
export const CHANGEABLE_LABELS = new Set(['INBOX', 'UNREAD']);

/** The headers sync keeps; everything rules need, and nothing from the body. */
export const SYNCED_HEADERS = [
  'From',
  'To',
  'Subject',
  'List-Unsubscribe',
  'List-Unsubscribe-Post',
  'List-Id',
  'Precedence',
  'Auto-Submitted',
] as const;

/** The headers one-click unsubscribe checks, read live just before it's used. */
export const UNSUBSCRIBE_HEADERS = [
  'From',
  'List-Unsubscribe',
  'List-Unsubscribe-Post',
  'Authentication-Results',
  'DKIM-Signature',
] as const;

export interface UnsubscribeHeaders {
  fromAddress: string;
  listUnsubscribe: string | null;
  listUnsubscribePost: string | null;
  /** Topmost first, as the email has them. */
  authenticationResults: string[];
  dkimSignatures: string[];
}

/** One email of a conversation, for reading, with its labels (such as UNREAD, INBOX, SENT). */
export interface ThreadEmail extends MessageContent {
  snippet: string;
  labelIds: string[];
}

export interface InboxMessage {
  id: string;
  subject: string;
  receivedAt: Date;
}

/** The most results one Gmail search returns, and the longest query it takes. */
export const SEARCH_MAX = 20;
export const SEARCH_QUERY_MAX = 500;

/** A message's metadata as sync stores it. */
export interface MessageHeaders {
  id: string;
  threadId: string;
  labelIds: string[];
  receivedAt: Date;
  snippet: string;
  fromName: string;
  fromAddress: string;
  toHeader: string;
  subject: string;
  listUnsubscribe: string | null;
  listUnsubscribePost: string | null;
  listId: string | null;
  precedence: string | null;
  autoSubmitted: string | null;
}

/** Gmail no longer has history from the requested position, so a full sync is needed. */
export class HistoryExpiredError extends Error {
  override name = 'HistoryExpiredError';
}

export interface GmailClientOptions {
  /** Points the client at the fake Gmail server for development and browser tests. */
  rootUrl?: string;
  limiter?: RateLimiter;
  retry?: RetryOptions;
}

function header(message: gmail_v1.Schema$Message, name: string): string | null {
  const found = message.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase());
  return found?.value?.trim() ?? null;
}

/** Every value of a header that can appear more than once, in the order the email has them. */
function headerValues(message: gmail_v1.Schema$Message, name: string): string[] {
  return (message.payload?.headers ?? [])
    .filter((h) => h.name?.toLowerCase() === name.toLowerCase())
    .flatMap((h) => (h.value ? [h.value] : []));
}

function toHeaders(message: gmail_v1.Schema$Message): MessageHeaders {
  const from = parseAddress(header(message, 'From') ?? '');
  return {
    id: message.id ?? '',
    threadId: message.threadId ?? '',
    labelIds: message.labelIds ?? [],
    receivedAt: new Date(Number(message.internalDate ?? 0)),
    snippet: decodeSnippet(message.snippet ?? ''),
    fromName: from.name,
    fromAddress: from.address,
    toHeader: header(message, 'To') ?? '',
    subject: header(message, 'Subject') ?? '',
    listUnsubscribe: header(message, 'List-Unsubscribe'),
    listUnsubscribePost: header(message, 'List-Unsubscribe-Post'),
    listId: header(message, 'List-Id'),
    precedence: header(message, 'Precedence'),
    autoSubmitted: header(message, 'Auto-Submitted'),
  };
}

function checkLabels(labels: string[]) {
  for (const label of labels) {
    if (!CHANGEABLE_LABELS.has(label)) {
      throw new Error(`Email Triage doesn’t change the ${label} label.`);
    }
  }
}

export function createGmailClient(auth: OAuth2Client, options: GmailClientOptions = {}) {
  const api = gmail({
    version: 'v1',
    auth,
    // Retries happen here, with backoff and the rate limiter, rather than in Google's library.
    retry: false,
    ...(options.rootUrl && { rootUrl: options.rootUrl }),
  });
  const limiter = options.limiter ?? noLimit;

  /** Waits for quota, makes the call, and retries if Gmail asks. Errors are Google's own. */
  function rawCall<T>(cost: number, request: () => Promise<{ data: T }>): Promise<T> {
    return withRetry(async () => {
      await limiter.take(cost);
      return (await request()).data;
    }, options.retry);
  }

  /** As rawCall, with errors explained in plain terms. */
  async function call<T>(cost: number, request: () => Promise<{ data: T }>): Promise<T> {
    try {
      return await rawCall(cost, request);
    } catch (error) {
      throw gmailError(error);
    }
  }

  /** Adds and removes labels: one message at a time costs 5 units, a batch of up to 1,000, 50. */
  async function changeLabels(ids: string[], add: string[], remove: string[]) {
    checkLabels([...add, ...remove]);
    if (ids.length === 1) {
      await call(QUOTA_COST.messagesModify, () =>
        api.users.messages.modify({
          userId: 'me',
          id: ids[0]!,
          requestBody: { addLabelIds: add, removeLabelIds: remove },
        }),
      );
      return;
    }
    for (let start = 0; start < ids.length; start += 1000) {
      const batch = ids.slice(start, start + 1000);
      await call(QUOTA_COST.messagesBatchModify, () =>
        api.users.messages.batchModify({
          userId: 'me',
          requestBody: { ids: batch, addLabelIds: add, removeLabelIds: remove },
        }),
      );
    }
  }

  /** A message's headers, labels and snippet, or null if it no longer exists. */
  async function messageHeaders(id: string): Promise<MessageHeaders | null> {
    try {
      const data = await rawCall(QUOTA_COST.messagesGetMetadata, () =>
        api.users.messages.get({
          userId: 'me',
          id,
          format: 'metadata',
          metadataHeaders: [...SYNCED_HEADERS],
        }),
      );
      return toHeaders(data);
    } catch (error) {
      if (googleErrorDetails(error).status === 404) return null;
      throw gmailError(error);
    }
  }

  return {
    /** The signed-in address and Gmail's current history position. */
    async profile() {
      const data = await call(QUOTA_COST.getProfile, () => api.users.getProfile({ userId: 'me' }));
      return { emailAddress: data.emailAddress ?? '', historyId: data.historyId ?? '' };
    },

    /** One page of inbox message IDs, newest first. */
    async inboxPage(pageToken?: string) {
      const data = await call(QUOTA_COST.messagesList, () =>
        api.users.messages.list({ userId: 'me', labelIds: ['INBOX'], maxResults: 500, pageToken }),
      );
      return {
        ids: (data.messages ?? []).flatMap((message) => message.id ?? []),
        nextPageToken: data.nextPageToken ?? undefined,
      };
    },

    messageHeaders,

    /** The headers one-click unsubscribe checks, or null if the message no longer exists. */
    async unsubscribeHeaders(id: string): Promise<UnsubscribeHeaders | null> {
      try {
        const data = await rawCall(QUOTA_COST.messagesGetMetadata, () =>
          api.users.messages.get({
            userId: 'me',
            id,
            format: 'metadata',
            metadataHeaders: [...UNSUBSCRIBE_HEADERS],
          }),
        );
        return {
          fromAddress: parseAddress(header(data, 'From') ?? '').address,
          listUnsubscribe: header(data, 'List-Unsubscribe'),
          listUnsubscribePost: header(data, 'List-Unsubscribe-Post'),
          authenticationResults: headerValues(data, 'Authentication-Results'),
          dkimSignatures: headerValues(data, 'DKIM-Signature'),
        };
      } catch (error) {
        if (googleErrorDetails(error).status === 404) return null;
        throw gmailError(error);
      }
    },

    /**
     * The IDs of messages that changed since a history position, and the new position. Throws
     * HistoryExpiredError when Gmail no longer has history that far back.
     */
    async changesSince(startHistoryId: string) {
      const ids = new Set<string>();
      let historyId = startHistoryId;
      let pageToken: string | undefined;
      do {
        let data: gmail_v1.Schema$ListHistoryResponse;
        try {
          data = await rawCall(QUOTA_COST.historyList, () =>
            api.users.history.list({
              userId: 'me',
              startHistoryId,
              pageToken,
              historyTypes: ['messageAdded', 'messageDeleted', 'labelAdded', 'labelRemoved'],
            }),
          );
        } catch (error) {
          if (googleErrorDetails(error).status === 404) throw new HistoryExpiredError();
          throw gmailError(error);
        }
        for (const record of data.history ?? []) {
          for (const message of record.messages ?? []) if (message.id) ids.add(message.id);
        }
        historyId = data.historyId ?? historyId;
        pageToken = data.nextPageToken ?? undefined;
      } while (pageToken);
      return { ids: [...ids], historyId };
    },

    /** The newest messages in the inbox, newest first, with only their Subject header. */
    async newestInboxMessages(count = 10): Promise<InboxMessage[]> {
      const list = await call(QUOTA_COST.messagesList, () =>
        api.users.messages.list({ userId: 'me', labelIds: ['INBOX'], maxResults: count }),
      );
      const ids = list.messages ?? [];
      const messages = await Promise.all(
        ids
          .flatMap((message) => message.id ?? [])
          .map((id) =>
            call(QUOTA_COST.messagesGetMetadata, () =>
              api.users.messages.get({
                userId: 'me',
                id,
                format: 'metadata',
                metadataHeaders: ['Subject'],
              }),
            ),
          ),
      );
      return messages
        .map((data) => ({
          id: data.id ?? '',
          subject: header(data, 'Subject') || '(no subject)',
          receivedAt: new Date(Number(data.internalDate ?? 0)),
        }))
        .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
    },

    /**
     * Searches all mail with a Gmail search query, archived mail included, for Ask. Returns the
     * headers, labels and snippet of up to `max` emails, newest first. Spam, Trash and drafts are
     * left out. Read-only: it changes nothing.
     */
    async search(query: string, max = SEARCH_MAX): Promise<MessageHeaders[]> {
      const q = query.trim();
      if (!q) throw new Error('A Gmail search needs a query.');
      if (q.length > SEARCH_QUERY_MAX) {
        throw new Error(`A Gmail search query can be at most ${SEARCH_QUERY_MAX} characters.`);
      }
      const list = await call(QUOTA_COST.messagesList, () =>
        api.users.messages.list({
          userId: 'me',
          // Gmail's OR binds tighter than the implied AND, so this applies to the whole query.
          q: `${q} -in:drafts`,
          maxResults: Math.min(Math.max(1, max), SEARCH_MAX),
          includeSpamTrash: false,
        }),
      );
      const ids = (list.messages ?? []).flatMap((message) => message.id ?? []);
      const found = await Promise.all(ids.map((id) => messageHeaders(id)));
      return found
        .filter((message): message is MessageHeaders => message !== null)
        .filter((message) => !message.labelIds.includes('DRAFT'))
        .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
    },

    /** A whole message for reading, or null if it no longer exists. Never stored. */
    async messageContent(id: string): Promise<MessageContent | null> {
      try {
        const data = await rawCall(QUOTA_COST.messagesGetFull, () =>
          api.users.messages.get({ userId: 'me', id, format: 'full' }),
        );
        return readContent(data);
      } catch (error) {
        if (googleErrorDetails(error).status === 404) return null;
        throw gmailError(error);
      }
    },

    /**
     * A whole conversation for reading, oldest first, including your replies and emails archived
     * earlier, or null if it no longer exists. Drafts and trashed emails are left out. Never stored.
     */
    async threadContent(threadId: string): Promise<ThreadEmail[] | null> {
      try {
        const data = await rawCall(QUOTA_COST.threadsGetFull, () =>
          api.users.threads.get({ userId: 'me', id: threadId, format: 'full' }),
        );
        return (data.messages ?? [])
          .filter((message) => {
            const labels = message.labelIds ?? [];
            return !labels.includes('TRASH') && !labels.includes('DRAFT');
          })
          .map((message) => ({
            ...readContent(message),
            snippet: decodeSnippet(message.snippet ?? ''),
            labelIds: message.labelIds ?? [],
          }))
          .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
      } catch (error) {
        if (googleErrorDetails(error).status === 404) return null;
        throw gmailError(error);
      }
    },

    /** Archives: removes the INBOX label. Nothing is deleted; the mail stays in All Mail. */
    archive: (ids: string[]) => changeLabels(ids, [], ['INBOX']),

    /** Undoes archiving: puts the INBOX label back. */
    unarchive: (ids: string[]) => changeLabels(ids, ['INBOX'], []),

    /** Marks messages read, as opening them in Gmail does. */
    markRead: (ids: string[]) => changeLabels(ids, [], ['UNREAD']),
  };
}

export type GmailClient = ReturnType<typeof createGmailClient>;
