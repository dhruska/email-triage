import type { Category } from './lib/categories';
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
  /** The local model's one-line summary, when it has read the email. */
  summary: string | null;
  /** The model's category and how sure it was, kept even when it wasn't sure enough to use. */
  modelCategory: Category | null;
  confidence: number | null;
  priority: boolean;
  deadline: string | null;
}

export interface Inbox {
  messages: MessageSummary[];
  /** Inbox counts by category, with Unsorted under 'unsorted'. */
  counts: Record<string, number>;
}

/** Why an email is on the Priority strip. */
export type AlertReason = 'vip' | 'security' | 'bill-due' | 'priority';

/** Categories the digest suggests clearing, in its order. Matches server/src/digest/digest.ts. */
export type SuggestedCategory = 'newsletters' | 'orders' | 'receipts' | 'fyi' | 'recruiter';

export interface Digest {
  edition: { name: 'morning' | 'evening'; since: string };
  alerts: Array<MessageSummary & { reasons: AlertReason[] }>;
  /** Inbox mail received since the edition began, by category, with Unsorted under 'unsorted'. */
  counts: Record<string, number>;
  needsYou: MessageSummary[];
  suggested: Array<{ category: SuggestedCategory; messages: MessageSummary[] }>;
  spam: number;
}

export interface MessageContent {
  id: string;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: string;
  receivedAt: string;
  html: string | null;
  text: string | null;
  hasEmbeddedImages: boolean;
  attachments: Array<{ filename: string; size: number }>;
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
  model: string;
  confidenceThreshold: number;
  retentionMonths: number;
  /** HH:MM in the Mac's time zone. */
  digestMorning: string;
  digestEvening: string;
  alertVip: boolean;
  alertSecurity: boolean;
  alertBills: boolean;
  alertPriority: boolean;
  billDueDays: number;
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

export const api = {
  session: () => request<{ signedIn: boolean; passwordSet: boolean }>('/auth/session'),
  login: (password: string) => request<void>('/auth/login', 'POST', { password }),
  logout: () => request<void>('/auth/logout', 'POST'),
  syncStatus: () => request<SyncStatus>('/sync'),
  inbox: () => request<Inbox>('/messages'),
  message: (id: string) => request<MessageContent>(`/messages/${encodeURIComponent(id)}`),
  archive: (ids: string[]) => request<{ archived: number }>('/messages/archive', 'POST', { ids }),
  unarchive: (ids: string[]) =>
    request<{ unarchived: number }>('/messages/unarchive', 'POST', { ids }),
  setCategory: (ids: string[], category: Category | null) =>
    request<{ updated: number }>('/messages/category', 'POST', { ids, category }),
  settings: () => request<Settings>('/settings'),
  saveSettings: (changes: Partial<Omit<Settings, 'modelStatus'>>) =>
    request<Settings>('/settings', 'POST', changes),
  learned: () => request<Learned>('/learned'),
  addSenderRule: (match: string, category: Category) =>
    request<{ moved: number }>('/sender-rules', 'POST', { match, category }),
  removeSenderRule: (match: string) =>
    request<{ moved: number }>('/sender-rules/remove', 'POST', { match }),
  saveExample: (messageId: string) =>
    request<{ saved: boolean }>('/examples', 'POST', { messageId }),
  removeExample: (id: number) => request<{ removed: boolean }>('/examples/remove', 'POST', { id }),
  digest: () => request<Digest>('/digest'),
  dismissAlerts: (ids: string[]) =>
    request<{ dismissed: number }>('/alerts/dismiss', 'POST', { ids }),
  vipSenders: () =>
    request<{ vipSenders: Array<{ match: string; createdAt: string }> }>('/vip-senders'),
  addVipSender: (match: string) => request<{ moved: number }>('/vip-senders', 'POST', { match }),
  removeVipSender: (match: string) =>
    request<{ moved: number }>('/vip-senders/remove', 'POST', { match }),
};
