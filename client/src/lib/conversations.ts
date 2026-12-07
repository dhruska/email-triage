import type { MessageSummary } from '@/api';
import type { Category } from '@/lib/categories';

/** Inbox emails from one Gmail thread, shown as one row. */
export interface Conversation {
  threadId: string;
  /** Its emails in the inbox, newest first. */
  messages: MessageSummary[];
  newest: MessageSummary;
  ids: string[];
  /** Every email in a conversation shares its category. */
  category: Category | null;
  /** True if any of its inbox emails is unread. */
  unread: boolean;
  /** Every inbox email in it is kept, so Today never suggests clearing it. */
  kept: boolean;
  /** The subject it started with. */
  subject: string;
  /** Who wrote its inbox emails, oldest first, each once. */
  senders: string[];
}

/**
 * Groups inbox emails, newest first, into conversations, newest first by their latest email.
 */
export function groupConversations(messages: MessageSummary[]): Conversation[] {
  const byThread = new Map<string, MessageSummary[]>();
  for (const message of messages) {
    byThread.set(message.threadId, [...(byThread.get(message.threadId) ?? []), message]);
  }
  return [...byThread.entries()].map(([threadId, emails]) => {
    const oldestFirst = [...emails].reverse();
    return {
      threadId,
      messages: emails,
      newest: emails[0]!,
      ids: emails.map((email) => email.id),
      category: emails[0]!.category,
      unread: emails.some((email) => email.unread),
      kept: emails.every((email) => email.kept),
      subject: oldestFirst[0]!.subject,
      senders: [...new Set(oldestFirst.map((email) => email.fromName || email.fromAddress))],
    };
  });
}

/** How many conversations these emails belong to, given the inbox they're in. */
export function conversationCount(ids: string[], inbox: MessageSummary[] | undefined): number {
  const wanted = new Set(ids);
  const threads = new Set(inbox?.filter((m) => wanted.has(m.id)).map((m) => m.threadId));
  return threads.size || ids.length;
}
