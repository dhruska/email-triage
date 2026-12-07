import { messages } from '../db/schema.js';

/** The columns the inbox and Today show for an email. Snippets are Gmail's; bodies are never stored. */
export const summaryColumns = {
  id: messages.id,
  threadId: messages.threadId,
  fromName: messages.fromName,
  fromAddress: messages.fromAddress,
  subject: messages.subject,
  snippet: messages.snippet,
  receivedAt: messages.receivedAt,
  unread: messages.unread,
  category: messages.category,
  categoryRule: messages.categoryRule,
  categorySetBy: messages.categorySetBy,
  hasUnsubscribe: messages.listUnsubscribe,
  summary: messages.summary,
  modelCategory: messages.modelCategory,
  confidence: messages.confidence,
  priority: messages.priority,
  deadline: messages.deadline,
  kept: messages.keptAt,
};

/**
 * A selected row as the app gets it: whether there's an unsubscribe header, not the header, and
 * whether you kept it, not when.
 */
export function toSummary<T extends { hasUnsubscribe: string | null; kept: Date | null }>({
  hasUnsubscribe,
  kept,
  ...row
}: T) {
  return { ...row, hasUnsubscribe: hasUnsubscribe !== null, kept: kept !== null };
}
