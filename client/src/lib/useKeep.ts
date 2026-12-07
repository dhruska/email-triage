import { api, type Inbox, type Today } from '@/api';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { MAIL_QUERIES, refreshMail } from './useArchive';

/**
 * Keeps conversations in the inbox: Today stops suggesting them for clearing, and Gmail doesn't
 * change. Covers every inbox email of each conversation. A toast offers Undo.
 */
export function useKeep() {
  const queryClient = useQueryClient();
  const unkeep = useMutation({
    mutationFn: api.unkeep,
    onError: (error) => toast.error(error.message),
    onSettled: () => refreshMail(queryClient),
  });

  return useMutation({
    mutationFn: api.keep,
    onMutate: async (ids: string[]) => {
      await Promise.all(MAIL_QUERIES.map((queryKey) => queryClient.cancelQueries({ queryKey })));
      const todayBefore = queryClient.getQueryData<Today>(['today']);
      const inboxBefore = queryClient.getQueryData<Inbox>(['inbox']);
      // The conversations these emails belong to leave the batch at once.
      const threads = new Set(
        [
          ...(inboxBefore?.messages ?? []),
          ...(todayBefore?.suggested.flatMap((g) => g.messages) ?? []),
        ]
          .filter((m) => ids.includes(m.id))
          .map((m) => m.threadId),
      );
      if (todayBefore) {
        queryClient.setQueryData<Today>(['today'], {
          ...todayBefore,
          suggested: todayBefore.suggested
            .map((g) => ({ ...g, messages: g.messages.filter((m) => !threads.has(m.threadId)) }))
            .filter((g) => g.messages.length > 0),
        });
      }
      if (inboxBefore) {
        queryClient.setQueryData<Inbox>(['inbox'], {
          ...inboxBefore,
          messages: inboxBefore.messages.map((m) =>
            threads.has(m.threadId) ? { ...m, kept: true } : m,
          ),
        });
      }
      return { todayBefore, inboxBefore };
    },
    onSuccess: ({ kept }) =>
      toast('Kept in your inbox. Today won’t suggest clearing it.', {
        action: kept.length > 0 ? { label: 'Undo', onClick: () => unkeep.mutate(kept) } : undefined,
      }),
    onError: (error, _ids, context) => {
      if (context?.todayBefore) queryClient.setQueryData(['today'], context.todayBefore);
      if (context?.inboxBefore) queryClient.setQueryData(['inbox'], context.inboxBefore);
      toast.error(error.message);
    },
    onSettled: () => refreshMail(queryClient),
  });
}

/** Stops keeping conversations, so Today may suggest clearing them again. */
export function useStopKeeping() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.unkeep,
    onSuccess: () => toast('No longer kept. Today may suggest clearing it.'),
    onError: (error) => toast.error(error.message),
    onSettled: () => refreshMail(queryClient),
  });
}
