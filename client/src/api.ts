import type { Category, Filter } from './lib/categories';
import { signInPath } from './lib/signIn';

export interface MessageSummary {
  id: string;
  threadId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  snippet: string;
  receivedAt: string;
  unread: boolean;
  category: Category | null;
  categoryRule: string | null;
  categorySetBy: 'rule' | 'model' | 'user' | null;
  hasUnsubscribe: boolean;
  /** The local model's one-sentence summary, when it has read the email. */
  summary: string | null;
  /** The model's category and how sure it was, kept even when it wasn't sure enough to use. */
  modelCategory: Category | null;
  confidence: number | null;
  priority: boolean;
  deadline: string | null;
  /** You chose to keep it in the inbox, so Today never suggests clearing it. */
  kept: boolean;
}

export interface Inbox {
  messages: MessageSummary[];
  /** Inbox counts by category, with Unsorted under 'unsorted'. */
  counts: Record<string, number>;
}

/** One sender's mail in the inbox, or in the part of it being shown. */
export interface InboxSender {
  address: string;
  name: string;
  unread: number;
  newestAt: string;
  newestSubject: string;
  /** Their emails, newest first, with the ones you kept apart. */
  ids: string[];
  keptIds: string[];
}

/** Why an email is on the Priority strip. */
export type AlertReason = 'vip' | 'security' | 'bill-due' | 'priority' | 'recruiter-match';

/**
 * Groups Today suggests clearing, in its order: mail from senders you unsubscribed from, then
 * categories. Matches server/src/today/today.ts.
 */
export type SuggestedCategory =
  'unsubscribed' | 'newsletters' | 'orders' | 'receipts' | 'fyi' | 'recruiter';

export interface QueueSender {
  address: string;
  name: string;
  /** Emails in the last 90 days, and how many were left unread. */
  total: number;
  unread: number;
  /** Their emails still in the inbox. */
  inInbox: number;
  newestAt: string;
  newestSubject: string;
  offers: { oneClick: boolean; link: boolean; mailto: boolean };
}

export interface DecidedSender extends QueueSender {
  status: 'unsubscribed' | 'kept' | 'snoozed' | 'ignoring';
  method: 'one-click' | 'link' | 'mailto' | null;
  decidedAt: string;
  snoozedUntil: string | null;
}

export interface UnsubscribeQueue {
  queue: QueueSender[];
  stillSending: DecidedSender[];
  decided: DecidedSender[];
}

export type UnsubscribeResult =
  | { status: 'unsubscribed'; method: string; archived: string[] }
  | {
      status: 'manual';
      /** Why the app didn't unsubscribe by itself, if it tried. */
      reason: string | null;
      /** The website a DNS filter on the Mac blocked, to allow there. */
      blockedHost: string | null;
      link: string | null;
      mailto: { address: string; subject: string; body: string } | null;
    };

export interface Today {
  /** `conversationIds`: every email of its conversation still in the inbox, archived together. */
  alerts: Array<MessageSummary & { reasons: AlertReason[]; conversationIds: string[] }>;
  /** Needs you conversations in the inbox. */
  needsYou: number;
  suggested: Array<{ category: SuggestedCategory; messages: MessageSummary[] }>;
  spam: number;
}

export interface RecruiterPay {
  min: number | null;
  max: number | null;
  currency: string;
  period: 'year' | 'month' | 'hour';
}

/** Job details, each null when the email didn't say. Matches server/src/model/classification.ts. */
export interface RecruiterDetails {
  company: string | null;
  role: string | null;
  level: string | null;
  pay: RecruiterPay | null;
  location: string | null;
  remote: boolean | null;
}

export interface RecruiterRow {
  threadId: string;
  /** The newest email in the conversation. */
  messageId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  receivedAt: string;
  emails: number;
  inInbox: boolean;
  details: RecruiterDetails;
  edited: boolean;
  reading: boolean;
  match:
    | { matches: true }
    | { matches: false; because: 'no-criteria' | 'no-pay' | 'pay-too-low' | 'location' };
}

export interface RecruiterFilters {
  q?: string;
  match?: boolean;
  remote?: boolean;
  pay?: boolean;
  inbox?: boolean;
}

export interface PushDeviceInfo {
  id: number;
  endpoint: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface MessageContent {
  id: string;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: string;
  receivedAt: string;
  /** Its Message-ID header, for opening it in Apple Mail; null when it has none. */
  messageId: string | null;
  html: string | null;
  text: string | null;
  hasEmbeddedImages: boolean;
  attachments: Array<{ filename: string; size: number }>;
}

/** One email of a conversation, as the conversation view shows it. */
export interface ThreadEmail extends MessageContent {
  snippet: string;
  /** Whether it was unread before the conversation was opened. */
  unread: boolean;
  inInbox: boolean;
  /** Sent by you. */
  sent: boolean;
}

export interface Thread {
  threadId: string;
  /** Oldest first, including your replies and emails archived earlier. */
  emails: ThreadEmail[];
}

export interface SyncStatus {
  account: string | null;
  lastSyncedAt: string | null;
  firstSyncDone: boolean;
  backfill: { total: number; done: number; startedAt: string | null; finishedAt: string | null };
  problem: { code: string; message: string; at: string } | null;
  model: {
    /** Inbox mail waiting for the local model. */
    waiting: number;
    ready: string | null;
    checkedAt: string | null;
    problem: { code: string; message: string; at: string } | null;
  };
}

export interface Settings {
  /** The model in use, chosen on the Mac with OLLAMA_MODEL in .env. Read-only here. */
  model: string;
  confidenceThreshold: number;
  retentionMonths: number;
  /** HH:MM in the Mac's time zone. */
  alertVip: boolean;
  alertSecurity: boolean;
  alertBills: boolean;
  alertPriority: boolean;
  billDueDays: number;
  alertRecruiter: boolean;
  /** Recruiter criteria: minimum pay per year, or null when not set. */
  recruiterMinPay: number | null;
  recruiterCurrency: string;
  recruiterLocations: string[];
  recruiterRemoteOk: boolean;
  /** Which kinds of Priority alert also send a push notification. */
  pushVip: boolean;
  pushSecurity: boolean;
  pushBills: boolean;
  pushPriority: boolean;
  pushRecruiter: boolean;
  /** Notifications wait during quiet hours (HH:MM, may cross midnight). */
  quietHours: boolean;
  quietStart: string;
  quietEnd: string;
  modelStatus: {
    ready: string | null;
    checkedAt: string | null;
    problem: { code: string; message: string } | null;
  };
}

export interface Learned {
  senderRules: Array<{ match: string; category: Category; createdAt: string }>;
  examples: Array<{
    id: number;
    fromName: string;
    fromAddress: string;
    subject: string;
    category: Category;
    createdAt: string;
  }>;
}

export interface Commit {
  commit: string;
  date: string;
  title: string;
}

/** A step deploy/update.sh records. Matches server/src/update/updater.ts. */
export type UpdateStep =
  'backup' | 'pull' | 'install' | 'build' | 'migrate' | 'restart' | 'start' | 'rollback';

export interface UpdateInfo {
  /** False when developing: updating from the app works only on the always-on Mac. */
  available: boolean;
  logPath: string | null;
  current: Commit | null;
  running: boolean;
  status: {
    state: 'running' | 'succeeded' | 'failed';
    step: UpdateStep;
    from: string;
    to: string | null;
    startedAt: string;
    finishedAt: string | null;
    onPreviousVersion: boolean;
  } | null;
}

/** What the worker has done so far for a question. Matches server/src/ask/store.ts. */
export type AskStep =
  | { kind: 'search'; query: string; found: number }
  | { kind: 'read'; count: number }
  | { kind: 'lookup'; found: number };

/** An email an answer came from. */
export interface AskSource {
  id: string;
  threadId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  receivedAt: string;
}

export interface Question {
  id: number;
  question: string;
  status: 'queued' | 'working' | 'answered' | 'failed';
  steps: AskStep[];
  answer: string | null;
  /** False when the answer is that the mail doesn't say. */
  found: boolean | null;
  sources: AskSource[];
  problem: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, method = 'GET', body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiError('Can’t reach Email Triage. Check your connection.', 0);
  }

  if (!response.ok) {
    const error: { message?: string; code?: string } | null = await response
      .json()
      .catch(() => null);
    // A session that ended, such as by signing out on another device, goes to sign-in and back.
    if (error?.code === 'SIGNED_OUT') window.location.assign(signInPath());
    throw new ApiError(error?.message ?? 'Can’t reach Email Triage.', response.status, error?.code);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

function inboxQuery(filter: Filter, more: Record<string, string> = {}) {
  const params = new URLSearchParams(more);
  if (filter === 'kept') params.set('kept', 'true');
  else if (filter !== 'all') params.set('category', filter);
  return params.toString();
}

export const api = {
  session: () => request<{ signedIn: boolean; passwordSet: boolean }>('/auth/session'),
  login: (password: string) => request<void>('/auth/login', 'POST', { password }),
  logout: () => request<void>('/auth/logout', 'POST'),
  syncStatus: () => request<SyncStatus>('/sync'),
  inbox: () => request<Inbox>('/messages'),
  inboxSenders: (filter: Filter) =>
    request<{ senders: InboxSender[] }>(`/messages/senders?${inboxQuery(filter)}`),
  /** One sender's inbox mail, newest first, up to 1,000 emails. */
  inboxFrom: (sender: string, filter: Filter) =>
    request<Inbox>(`/messages?${inboxQuery(filter, { sender, limit: '1000' })}`),
  thread: (id: string) => request<Thread>(`/messages/${encodeURIComponent(id)}/thread`),
  archive: (ids: string[]) => request<{ archived: number }>('/messages/archive', 'POST', { ids }),
  keep: (ids: string[]) => request<{ kept: string[] }>('/messages/keep', 'POST', { ids }),
  unkeep: (ids: string[]) => request<{ unkept: number }>('/messages/unkeep', 'POST', { ids }),
  unarchive: (ids: string[]) =>
    request<{ unarchived: number }>('/messages/unarchive', 'POST', { ids }),
  setCategory: (ids: string[], category: Category | null) =>
    request<{ updated: number }>('/messages/category', 'POST', { ids, category }),
  settings: () => request<Settings>('/settings'),
  saveSettings: (changes: Partial<Omit<Settings, 'modelStatus' | 'model'>>) =>
    request<Settings>('/settings', 'POST', changes),
  learned: () => request<Learned>('/learned'),
  addSenderRule: (match: string, category: Category) =>
    request<{ moved: number }>('/sender-rules', 'POST', { match, category }),
  removeSenderRule: (match: string) =>
    request<{ moved: number }>('/sender-rules/remove', 'POST', { match }),
  saveExample: (messageId: string) =>
    request<{ saved: boolean }>('/examples', 'POST', { messageId }),
  removeExample: (id: number) => request<{ removed: boolean }>('/examples/remove', 'POST', { id }),
  today: () => request<Today>('/today'),
  dismissAlerts: (ids: string[]) =>
    request<{ dismissed: number }>('/alerts/dismiss', 'POST', { ids }),
  restoreAlerts: (ids: string[]) =>
    request<{ restored: number }>('/alerts/restore', 'POST', { ids }),
  recruiters: (filters: RecruiterFilters) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value === true) query.set(key, 'true');
      else if (typeof value === 'string' && value.trim()) query.set(key, value.trim());
    }
    const search = query.toString();
    return request<{ rows: RecruiterRow[]; total: number; criteriaSet: boolean }>(
      `/recruiters${search ? `?${search}` : ''}`,
    );
  },
  saveRecruiterDetails: (messageId: string, details: RecruiterDetails) =>
    request<{ saved: boolean }>('/recruiters/details', 'POST', { messageId, details }),
  pushKey: () => request<{ publicKey: string }>('/push/key'),
  pushDevices: () => request<{ devices: PushDeviceInfo[] }>('/push/devices'),
  addPushDevice: (subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    name: string;
  }) => request<{ id: number }>('/push/devices', 'POST', subscription),
  removePushDevice: (endpoint: string) =>
    request<{ removed: boolean }>('/push/devices/remove', 'POST', { endpoint }),
  testPush: (endpoint: string) => request<{ sent: boolean }>('/push/test', 'POST', { endpoint }),
  unsubscribeQueue: () => request<UnsubscribeQueue>('/unsubscribe'),
  unsubscribe: (address: string) => request<UnsubscribeResult>('/unsubscribe', 'POST', { address }),
  unsubscribeDone: (address: string, method: 'link' | 'mailto') =>
    request<Extract<UnsubscribeResult, { status: 'unsubscribed' }>>('/unsubscribe/done', 'POST', {
      address,
      method,
    }),
  keepSender: (address: string) =>
    request<{ status: string }>('/unsubscribe/keep', 'POST', { address }),
  snoozeSender: (address: string) =>
    request<{ status: string; snoozedUntil: string }>('/unsubscribe/snooze', 'POST', { address }),
  archiveSender: (address: string) =>
    request<{ archived: string[] }>('/unsubscribe/archive', 'POST', { address }),
  undoSender: (address: string) =>
    request<{ status: string }>('/unsubscribe/undo', 'POST', { address }),
  update: () => request<UpdateInfo>('/update'),
  checkForUpdates: () =>
    request<{ current: Commit | null; pending: Commit[] }>('/update/check', 'POST'),
  startUpdate: () => request<{ requestedAt: string }>('/update/start', 'POST'),
  questions: () => request<{ questions: Question[] }>('/questions'),
  ask: (question: string) => request<{ question: Question }>('/questions', 'POST', { question }),
  removeQuestion: (id: number) =>
    request<{ removed: boolean }>('/questions/remove', 'POST', { id }),
  clearQuestions: () => request<{ removed: number }>('/questions/clear', 'POST'),
  vipSenders: () =>
    request<{ vipSenders: Array<{ match: string; createdAt: string }> }>('/vip-senders'),
  addVipSender: (match: string) => request<{ moved: number }>('/vip-senders', 'POST', { match }),
  removeVipSender: (match: string) =>
    request<{ moved: number }>('/vip-senders/remove', 'POST', { match }),
};
