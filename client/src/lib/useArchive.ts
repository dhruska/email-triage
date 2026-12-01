import { api, type Inbox } from '@/api';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

/**
 * Archives mail: it leaves the inbox list at once, then Gmail is told. A toast offers Undo, which
 * puts it back in Gmail's inbox. If Gmail can't be reached, the mail comes back with the reason.
 */
export function useArchive() {
  const queryClient = useQueryClient();

  const unarchive = useMutation({
    mutationFn: api.unarchive,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['inbox'] }),
    onError: (error) => toast.error(error.message),
  });

  return useMutation({
    mutationFn: api.archive,
    onMutate: async (ids: string[]) => {
      await queryClient.cancelQueries({ queryKey: ['inbox'] });
      const before = queryClient.getQueryData<Inbox>(['inbox']);
      if (before) {
        const gone = new Set(ids);
        const counts = { ...before.counts };
        for (const message of before.messages) {
          if (!gone.has(message.id)) continue;
          const key = message.category ?? 'unsorted';
          counts[key] = Math.max(0, (counts[key] ?? 1) - 1);
        }
        queryClient.setQueryData<Inbox>(['inbox'], {
          messages: before.messages.filter((message) => !gone.has(message.id)),
          counts,
        });
      }
      return { before };
    },
    onSuccess: (_result, ids) => {
      toast(ids.length === 1 ? 'Archived' : `Archived ${ids.length}`, {
        action: { label: 'Undo', onClick: () => unarchive.mutate(ids) },
      });
    },
    onError: (error, _ids, context) => {
      if (context?.before) queryClient.setQueryData(['inbox'], context.before);
      toast.error(error.message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['inbox'] }),
  });
}
