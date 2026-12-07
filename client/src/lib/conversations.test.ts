import { describe, expect, it } from 'vitest';
import type { MessageSummary } from '@/api';
import { conversationCount, groupConversations } from './conversations';

function message(
  id: string,
  threadId: string,
  extra: Partial<MessageSummary> = {},
): MessageSummary {
  return {
    id,
    threadId,
    fromName: 'Alex Kim',
    fromAddress: 'alex.kim@example.com',
    subject: 'Hike Sunday?',
    snippet: '',
    receivedAt: '2026-12-01T10:00:00Z',
    unread: false,
    category: null,
    categoryRule: null,
    categorySetBy: null,
    hasUnsubscribe: false,
    summary: null,
    modelCategory: null,
    confidence: null,
    priority: false,
    deadline: null,
    kept: false,
    ...extra,
  };
}

describe('groupConversations', () => {
  it('counts a conversation as kept only while every inbox email in it is', () => {
    const [kept] = groupConversations([
      message('a', 't1', { kept: true }),
      message('b', 't1', { kept: true }),
    ]);
    expect(kept!.kept).toBe(true);
    const [followedUp] = groupConversations([
      message('c', 't1'),
      message('a', 't1', { kept: true }),
    ]);
    expect(followedUp!.kept).toBe(false);
  });

  const inbox = [
    message('c', 't1', { subject: 'Re: Hike Sunday?', unread: true, fromName: 'Sam Park' }),
    message('x', 't2', { subject: 'Your receipt', fromName: 'Acme Store', category: 'receipts' }),
    message('b', 't1', { subject: 'Re: Hike Sunday?' }),
    message('a', 't1', { subject: 'Hike Sunday?' }),
  ];

  it('makes one row per thread, in order of each one’s newest email', () => {
    const conversations = groupConversations(inbox);
    expect(conversations.map((c) => c.threadId)).toEqual(['t1', 't2']);
    expect(conversations[0]!.ids).toEqual(['c', 'b', 'a']);
    expect(conversations[0]!.newest.id).toBe('c');
  });

  it('takes the first subject, each sender once in order, and is unread if any email is', () => {
    const [hike, receipt] = groupConversations(inbox);
    expect(hike).toMatchObject({
      subject: 'Hike Sunday?',
      senders: ['Alex Kim', 'Sam Park'],
      unread: true,
    });
    expect(receipt).toMatchObject({ category: 'receipts', unread: false, senders: ['Acme Store'] });
  });
});

describe('conversationCount', () => {
  it('counts the conversations the emails belong to', () => {
    const inbox = [message('a', 't1'), message('b', 't1'), message('c', 't2')];
    expect(conversationCount(['a', 'b', 'c'], inbox)).toBe(2);
    expect(conversationCount(['a'], inbox)).toBe(1);
  });
});
