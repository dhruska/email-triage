/*
 * A stand-in for Gmail's API, holding made-up mail in memory. Tests use it through MSW; the fake
 * Gmail server uses it for browser tests and for trying the app without a Google account. It
 * answers only the calls Email Triage makes. Anything else, such as sending, gets a 404, so a
 * mistake shows up as a failure rather than going unnoticed.
 */
import { gmailQuery } from './search.js';

export interface FakeMessageInput {
  id?: string;
  threadId?: string;
  from: string;
  to?: string;
  subject: string;
  receivedAt: string | Date;
  /** Gmail labels; INBOX and UNREAD by default. */
  labels?: string[];
  /** Extra headers, such as List-Unsubscribe. */
  headers?: Record<string, string>;
  text?: string;
  html?: string;
}

interface StoredMessage {
  id: string;
  threadId: string;
  labelIds: Set<string>;
  internalDate: number;
  headers: Array<{ name: string; value: string }>;
  text?: string;
  html?: string;
  snippet: string;
}

interface HistoryRecord {
  id: number;
  messageId: string;
  threadId: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

function apiError(status: number, message: string, reason: string) {
  return json(
    { error: { code: status, message, errors: [{ message, domain: 'global', reason }] } },
    status,
  );
}

const base64url = (text: string) => Buffer.from(text, 'utf8').toString('base64url');

function snippetOf(input: FakeMessageInput): string {
  const text = input.text ?? (input.html ?? '').replace(/<[^>]*>/g, ' ');
  const plain = text.replace(/\s+/g, ' ').trim().slice(0, 140);
  return plain
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&#39;');
}

export class FakeMailbox {
  readonly account: string;
  private mail = new Map<string, StoredMessage>();
  private history: HistoryRecord[] = [];
  private historyId = 1000;
  private oldestHistoryId = 1000;
  private nextId = 1;
  private failures: Array<{ status: number; reason: string; retryAfter?: number }> = [];
  /** Every API request, as `METHOD path?query`, for tests to check what was called. */
  readonly requests: string[] = [];

  constructor(account = 'you@example.com') {
    this.account = account;
  }

  /** Delivers a message, as if it just arrived. Returns its ID. */
  deliver(input: FakeMessageInput): string {
    const id = input.id ?? (0x18c000000000 + this.nextId++).toString(16);
    const headers = [
      { name: 'From', value: input.from },
      { name: 'To', value: input.to ?? this.account },
      { name: 'Subject', value: input.subject },
      { name: 'Date', value: new Date(input.receivedAt).toUTCString() },
      { name: 'Message-ID', value: `<${id}@mail.example.com>` },
      ...Object.entries(input.headers ?? {}).map(([name, value]) => ({ name, value })),
    ];
    const message: StoredMessage = {
      id,
      threadId: input.threadId ?? id,
      labelIds: new Set(input.labels ?? ['INBOX', 'UNREAD']),
      internalDate: new Date(input.receivedAt).getTime(),
      headers,
      text: input.text,
      html: input.html,
      snippet: snippetOf(input),
    };
    this.mail.set(id, message);
    this.record(message);
    return id;
  }

  /** Changes labels from Gmail's side, as archiving in the Gmail app would. */
  changeLabels(id: string, add: string[], remove: string[]) {
    const message = this.mail.get(id);
    if (!message) throw new Error(`No message ${id}`);
    for (const label of add) message.labelIds.add(label);
    for (const label of remove) message.labelIds.delete(label);
    this.record(message);
  }

  /** Deletes a message from Gmail's side, as emptying the trash would. */
  remove(id: string) {
    const message = this.mail.get(id);
    if (!message) return;
    this.mail.delete(id);
    this.record(message);
  }

  /** Makes Gmail forget history, so the next history request needs a full sync. */
  expireHistory() {
    this.oldestHistoryId = this.historyId + 1;
  }

  /** The next API request fails with this status and reason, as Gmail's errors look. */
  failNext(status: number, reason: string, retryAfter?: number) {
    this.failures.push({ status, reason, retryAfter });
  }

  labels(id: string): string[] {
    return [...(this.mail.get(id)?.labelIds ?? [])].sort();
  }

  get size() {
    return this.mail.size;
  }

  /** How many messages are in the inbox; sent mail isn't. */
  get inboxSize() {
    return [...this.mail.values()].filter((m) => m.labelIds.has('INBOX')).length;
  }

  private record(message: StoredMessage) {
    this.historyId += 1;
    this.history.push({ id: this.historyId, messageId: message.id, threadId: message.threadId });
  }

  private sorted(): StoredMessage[] {
    return [...this.mail.values()].sort((a, b) => b.internalDate - a.internalDate);
  }

  private resource(message: StoredMessage, format: string, wanted: string[]) {
    const common = {
      id: message.id,
      threadId: message.threadId,
      labelIds: [...message.labelIds],
      snippet: message.snippet,
      historyId: String(this.historyId),
      internalDate: String(message.internalDate),
      sizeEstimate: (message.text ?? message.html ?? '').length + 500,
    };
    if (format === 'minimal') return common;
    if (format === 'metadata') {
      const names = wanted.map((name) => name.toLowerCase());
      return {
        ...common,
        payload: {
          mimeType: 'multipart/alternative',
          headers: message.headers.filter(
            (h) => names.length === 0 || names.includes(h.name.toLowerCase()),
          ),
        },
      };
    }
    const parts = [
      ...(message.text !== undefined
        ? [{ partId: '0', mimeType: 'text/plain', body: { data: base64url(message.text) } }]
        : []),
      ...(message.html !== undefined
        ? [{ partId: '1', mimeType: 'text/html', body: { data: base64url(message.html) } }]
        : []),
    ];
    return {
      ...common,
      payload: { partId: '', mimeType: 'multipart/alternative', headers: message.headers, parts },
    };
  }

  /** Answers a request to Gmail's API, as fetch would. */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/gmail\/v1\/users\/me\//, '');
    this.requests.push(`${request.method} ${path}${url.search}`);

    if (!/^Bearer \S+/.test(request.headers.get('authorization') ?? '')) {
      return apiError(401, 'Request is missing required authentication credential.', 'authError');
    }
    const failure = this.failures.shift();
    if (failure) {
      const response = apiError(failure.status, 'Made-up failure', failure.reason);
      if (failure.retryAfter) response.headers.set('retry-after', String(failure.retryAfter));
      return response;
    }

    const params = url.searchParams;
    if (request.method === 'GET' && path === 'profile') {
      return json({
        emailAddress: this.account,
        messagesTotal: this.mail.size,
        threadsTotal: this.mail.size,
        historyId: String(this.historyId),
      });
    }

    if (request.method === 'GET' && path === 'messages') {
      const labels = params.getAll('labelIds');
      const query = params.get('q');
      const matches = query ? gmailQuery(query) : () => true;
      // Like Gmail, leaves out Spam and Trash unless asked for them.
      const spamTrash = params.get('includeSpamTrash') === 'true';
      const matching = this.sorted().filter(
        (m) =>
          labels.every((label) => m.labelIds.has(label)) &&
          (spamTrash || (!m.labelIds.has('SPAM') && !m.labelIds.has('TRASH'))) &&
          matches(m),
      );
      const max = Math.min(Number(params.get('maxResults') ?? 100), 500);
      const start = Number(params.get('pageToken') ?? 0);
      const page = matching.slice(start, start + max);
      const next = start + max < matching.length ? String(start + max) : undefined;
      return json({
        ...(page.length > 0 && { messages: page.map((m) => ({ id: m.id, threadId: m.threadId })) }),
        ...(next && { nextPageToken: next }),
        resultSizeEstimate: matching.length,
      });
    }

    const get = /^messages\/([^/]+)$/.exec(path);
    if (request.method === 'GET' && get) {
      const message = this.mail.get(decodeURIComponent(get[1]!));
      if (!message) return apiError(404, 'Requested entity was not found.', 'notFound');
      return json(
        this.resource(message, params.get('format') ?? 'full', params.getAll('metadataHeaders')),
      );
    }

    const thread = /^threads\/([^/]+)$/.exec(path);
    if (request.method === 'GET' && thread) {
      const threadId = decodeURIComponent(thread[1]!);
      const emails = this.sorted()
        .filter((m) => m.threadId === threadId)
        .reverse();
      if (emails.length === 0) return apiError(404, 'Requested entity was not found.', 'notFound');
      const format = params.get('format') ?? 'full';
      return json({
        id: threadId,
        historyId: String(this.historyId),
        messages: emails.map((m) => this.resource(m, format, params.getAll('metadataHeaders'))),
      });
    }

    const modify = /^messages\/([^/]+)\/modify$/.exec(path);
    if (request.method === 'POST' && modify) {
      const id = decodeURIComponent(modify[1]!);
      if (!this.mail.has(id)) return apiError(404, 'Requested entity was not found.', 'notFound');
      const body = (await request.json()) as { addLabelIds?: string[]; removeLabelIds?: string[] };
      this.changeLabels(id, body.addLabelIds ?? [], body.removeLabelIds ?? []);
      return json(this.resource(this.mail.get(id)!, 'minimal', []));
    }

    if (request.method === 'POST' && path === 'messages/batchModify') {
      const body = (await request.json()) as {
        ids?: string[];
        addLabelIds?: string[];
        removeLabelIds?: string[];
      };
      for (const id of body.ids ?? []) {
        if (this.mail.has(id)) {
          this.changeLabels(id, body.addLabelIds ?? [], body.removeLabelIds ?? []);
        }
      }
      return new Response(null, { status: 204 });
    }

    if (request.method === 'GET' && path === 'history') {
      const start = Number(params.get('startHistoryId'));
      if (!Number.isFinite(start) || start < this.oldestHistoryId) {
        return apiError(404, 'Requested entity was not found.', 'notFound');
      }
      const records = this.history.filter((record) => record.id > start);
      const max = 100;
      const offset = Number(params.get('pageToken') ?? 0);
      const page = records.slice(offset, offset + max);
      const next = offset + max < records.length ? String(offset + max) : undefined;
      return json({
        ...(page.length > 0 && {
          history: page.map((record) => ({
            id: String(record.id),
            messages: [{ id: record.messageId, threadId: record.threadId }],
          })),
        }),
        ...(next && { nextPageToken: next }),
        historyId: String(this.historyId),
      });
    }

    return apiError(
      404,
      `Email Triage’s fake Gmail doesn’t answer ${request.method} ${path}`,
      'notFound',
    );
  }
}
