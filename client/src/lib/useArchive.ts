import { api, type Inbox, type Today } from '@/api';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { conversationCount } from './conversations';

/** Lists that show inbox mail and change when mail is archived, moved or put back. */
export const MAIL_QUERIES = [['inbox'], ['today']] as const;

export function refreshMail(queryClient: QueryClient) {
  for (const queryKey of MAIL_QUERIES) void queryClient.invalidateQueries({ queryKey });
}

/** Today without the given emails. */
function todayWithout(today: Today, gone: Set<string>): Today {
  const keep = <T extends { id: string }>(list: T[]) => list.filter((m) => !gone.has(m.id));
  return {
    ...today,
    alerts: keep(today.alerts),
    suggested: today.suggested
      .map((group) => ({ ...group, messages: keep(group.messages) }))
      .filter((group) => group.messages.length > 0),
  };
}

/**
 * Archives mail: it leaves the inbox and Today at once, then Gmail is told. A toast offers
 * Undo, which puts it back in Gmail's inbox. If Gmail can't be reached, the mail comes back with
 * the reason.
 */
export function useArchive() {
  const queryClient = useQueryClient();

  const unarchive = useMutation({
    mutationFn: api.unarchive,
    onSettled: () => refreshMail(queryClient),
    onError: (error) => toast.error(error.message),
  });

  return useMutation({
    mutationFn: api.archive,
    onMutate: async (ids: string[]) => {
      await Promise.all(MAIL_QUERIES.map((queryKey) => queryClient.cancelQueries({ queryKey })));
      const gone = new Set(ids);
      const before = queryClient.getQueryData<Inbox>(['inbox']);
      const todayBefore = queryClient.getQueryData<Today>(['today']);
      if (before) {
        // Counts are of conversations: one goes down when none of its emails are left.
        const messages = before.messages.filter((message) => !gone.has(message.id));
        const left = new Set(messages.map((message) => message.threadId));
        const emptied = new Map<string, string>();
        for (const message of before.messages) {
          if (gone.has(message.id) && !left.has(message.threadId)) {
            emptied.set(message.threadId, message.category ?? 'unsorted');
          }
        }
        const counts = { ...before.counts };
        for (const key of emptied.values()) counts[key] = Math.max(0, (counts[key] ?? 1) - 1);
        queryClient.setQueryData<Inbox>(['inbox'], { messages, counts });
      }
      if (todayBefore) queryClient.setQueryData(['today'], todayWithout(todayBefore, gone));
      return { before, todayBefore };
    },
    onSuccess: (_result, ids, context) => {
      // Counted by conversation, from whichever lists showed these emails.
      const shown = [
        ...(context?.before?.messages ?? []),
        ...(context?.todayBefore?.alerts ?? []),
        ...(context?.todayBefore?.suggested.flatMap((group) => group.messages) ?? []),
      ];
      const count = conversationCount(ids, shown);
      toast(count === 1 ? 'Archived' : `Archived ${count}`, {
        action: { label: 'Undo', onClick: () => unarchive.mutate(ids) },
      });
    },
    onError: (error, _ids, context) => {
      if (context?.before) queryClient.setQueryData(['inbox'], context.before);
      if (context?.todayBefore) queryClient.setQueryData(['today'], context.todayBefore);
      toast.error(error.message);
    },
    onSettled: () => refreshMail(queryClient),
  });
}
